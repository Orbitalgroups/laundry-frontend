import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:http/http.dart' as http;
import 'package:latlong2/latlong.dart';

import 'handover_map.dart';
import 'orbitals_theme.dart';
import 'us_state_field.dart';

void main() => runApp(const Orbitals(accountType: MobileAccount.customer));

enum MobileAccount {
  customer(
    'Laundora Customer',
    'customer',
    Icons.local_laundry_service_outlined,
  ),
  rider('Laundora Rider', 'rider', Icons.pedal_bike);

  const MobileAccount(this.title, this.role, this.icon);

  final String title;
  final String role;
  final IconData icon;
}

Future<void> requestLocationPermission() async {
  if (!await Geolocator.isLocationServiceEnabled()) {
    throw Exception('Turn on location services to use your current position.');
  }
  var permission = await Geolocator.checkPermission();
  if (permission == LocationPermission.denied) {
    permission = await Geolocator.requestPermission();
  }
  if (permission != LocationPermission.whileInUse &&
      permission != LocationPermission.always) {
    throw Exception(
      'Allow location access in device settings to use your current position.',
    );
  }
}

typedef Json = Map<String, dynamic>;
List<Json> rows(Json data, String name) =>
    (data[name] as List? ?? []).cast<Json>();
String money(num cents) => '\$${(cents / 100).toStringAsFixed(2)}';

class Orbitals extends StatelessWidget {
  const Orbitals({super.key, required this.accountType, this.client});

  final MobileAccount accountType;
  final http.Client? client;

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: accountType.title,
    theme: orbitalsTheme(),
    home: Workspace(accountType: accountType, client: client),
  );
}

class CustomerBrand extends StatelessWidget {
  const CustomerBrand({super.key, this.page});

  final String? page;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: Image.asset(
          'assets/laundora/logo.png',
          package: 'orbitals_mobile',
          width: 34,
          height: 38,
          fit: BoxFit.contain,
          excludeFromSemantics: true,
        ),
      ),
      const SizedBox(width: 10),
      Expanded(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              MobileAccount.customer.title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
            ),
            if (page != null)
              Text(
                page!,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(context).textTheme.bodySmall,
              ),
          ],
        ),
      ),
    ],
  );
}

class Workspace extends StatefulWidget {
  const Workspace({super.key, required this.accountType, this.client});

  final MobileAccount accountType;
  final http.Client? client;

  @override
  State<Workspace> createState() => _WorkspaceState();
}

class ApiRequestException implements Exception {
  const ApiRequestException(this.status, this.message);

  final int status;
  final String message;

  @override
  String toString() => message;
}

class _WorkspaceState extends State<Workspace> {
  static const endpoint = String.fromEnvironment(
    'API_URL',
    defaultValue: kIsWeb ? '/api/v1' : 'http://10.0.2.2:8080/api/v1',
  );
  late final client = widget.client ?? http.Client();
  final random = Random.secure();
  Timer? timer;
  bool foreground = true;
  bool pollInFlight = false;
  int pollFailures = 0;
  String? cachedOrderTag;
  String? cachedOrderId;
  Timer? trackingTimer;
  late final AppLifecycleListener lifecycle;
  String? trackedJob;
  bool updatingLocation = false;
  String? token;
  Json workspace = {};
  bool busy = false;
  int tab = 0;
  int revision = 0;
  String query = '';
  String? selectedShop;
  String? selectedOrder;
  String? selectedJob;
  String riderQueue = 'Open jobs';
  DateTime? lastSync;
  bool connectionDelayed = false;
  bool orderFinish = false;
  String? serviceFilter;
  bool allShopLocations = false;
  bool demoEnabled = false;
  bool passwordResetEnabled = false;
  bool routeEstimatesEnabled = false;
  final routeEstimates = <String, Json>{};
  bool registering = false;
  bool authPasswordVisible = false;
  final identifier = TextEditingController();
  final password = TextEditingController();
  final firstName = TextEditingController();
  final lastName = TextEditingController();
  final phone = TextEditingController();
  final pickupStreet = TextEditingController();
  final pickupUnit = TextEditingController();
  final pickupCity = TextEditingController();
  String pickupState = '';
  final pickupZip = TextEditingController();
  final confirmPassword = TextEditingController();
  Timer? laundrySearchTimer;
  Json? laundryPage;
  bool usePaginatedDiscovery = false;
  bool loadingLaundries = false;
  String? laundrySearchError;
  int laundrySearchRevision = 0;
  final authForm = GlobalKey<FormState>();

  String get role => (workspace['profile'] as Json?)?['role'] ?? '';

  Future<Json> request(
    String path, [
    Json? body,
    String? etag,
    ValueChanged<String?>? receiveEtag,
  ]) async {
    final uri = Uri.base.resolve('$endpoint/$path');
    final headers = {
      if (token != null) 'Authorization': 'Bearer $token',
      if (body != null) 'Content-Type': 'application/json',
      if (etag != null) 'If-None-Match': etag,
    };
    final http.Response response;
    try {
      response =
          await (body == null
                  ? client.get(uri, headers: headers)
                  : client.post(uri, headers: headers, body: jsonEncode(body)))
              .timeout(const Duration(seconds: 12));
    } on http.ClientException {
      throw Exception(
        'Can’t reach the Laundora server at ${uri.origin}. Check that it is running and try again.',
      );
    } on TimeoutException {
      throw Exception(
        'The Laundora server took too long to respond. Try again.',
      );
    }
    if (response.statusCode == 304) return {};
    if (response.statusCode == 204) return {};
    final result = jsonDecode(utf8.decode(response.bodyBytes)) as Json;
    if (response.statusCode >= 400) {
      throw ApiRequestException(
        response.statusCode,
        result['error'] as String? ?? 'Request failed',
      );
    }
    receiveEtag?.call(response.headers['etag']);
    return result;
  }

  Future<bool> perform(Future<void> Function() operation) async {
    if (busy) return false;
    setState(() => busy = true);
    try {
      await operation();
      return true;
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(error.toString())));
      }
      return false;
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> refresh() async {
    final currentToken = token;
    final currentRevision = revision;
    final next = await request('workspace');
    if (mounted && currentToken == token && currentRevision == revision) {
      setState(() {
        cachedOrderTag = cachedOrderId = null;
        workspace = next;
        lastSync = DateTime.now();
        connectionDelayed = false;
      });
      if (trackedJob != null && !hasActiveJob(trackedJob!)) stopTracking();
    }
  }

  String? get focusedOrderId {
    if (role == 'customer')
      return tab == 1 && !orderFinish ? selectedOrder : null;
    if (role != 'rider' || tab != 0 || selectedJob == null) return null;
    return rows(workspace, 'orders')
            .where(
              (order) => rows(order, 'jobs').any(
                (job) =>
                    job['id'] == selectedJob && job['trackingStop'] != null,
              ),
            )
            .firstOrNull?['id']
        as String?;
  }

  void schedulePoll({bool immediate = false}) {
    timer?.cancel();
    if (!mounted || !foreground || token == null || pollInFlight) return;
    final interval = pollFailures > 0
        ? Duration(seconds: min(120, 8 * (1 << pollFailures)))
        : focusedOrderId != null
        ? const Duration(seconds: 5)
        : role == 'rider' && tab == 0
        ? const Duration(seconds: 15)
        : const Duration(seconds: 60);
    timer = Timer(immediate ? Duration.zero : interval, pollWorkspace);
  }

  Future<void> pollWorkspace() async {
    if (busy || pollInFlight || !foreground || token == null) {
      schedulePoll();
      return;
    }
    pollInFlight = true;
    final orderId = focusedOrderId;
    final currentToken = token;
    final currentRevision = revision;
    try {
      if (orderId == null) {
        await refresh();
      } else {
        String? nextTag;
        final Json order;
        try {
          order = await request(
            'orders/${Uri.encodeComponent(orderId)}/tracking',
            null,
            cachedOrderId == orderId ? cachedOrderTag : null,
            (tag) => nextTag = tag,
          );
        } on ApiRequestException catch (error) {
          if (error.status != 404) rethrow;
          await refresh();
          return;
        }
        if (mounted &&
            foreground &&
            token == currentToken &&
            revision == currentRevision &&
            focusedOrderId == orderId) {
          setState(() {
            if (order.isNotEmpty) {
              workspace = {
                ...workspace,
                'orders': [
                  for (final item in rows(workspace, 'orders'))
                    item['id'] == orderId ? order : item,
                ],
              };
              cachedOrderId = orderId;
              cachedOrderTag = nextTag;
            }
            lastSync = DateTime.now();
            connectionDelayed = false;
          });
          final sharing = trackedJob;
          if (sharing != null && !hasActiveJob(sharing)) stopTracking();
        }
      }
      pollFailures = 0;
    } catch (_) {
      pollFailures = min(pollFailures + 1, 4);
      if (mounted && token == currentToken)
        setState(() => connectionDelayed = true);
    } finally {
      pollInFlight = false;
      schedulePoll();
    }
  }

  void pauseUpdates() {
    foreground = false;
    timer?.cancel();
    stopTracking();
  }

  void resumeUpdates() {
    foreground = true;
    schedulePoll(immediate: true);
  }

  @override
  void initState() {
    super.initState();
    registering = Uri.base.queryParameters['signup'] == '1';
    lifecycle = AppLifecycleListener(
      onPause: pauseUpdates,
      onHide: pauseUpdates,
      onResume: resumeUpdates,
      onShow: resumeUpdates,
    );
    loadConfiguration();
  }

  Future<void> loadConfiguration() async {
    try {
      final config = await request('configuration');
      if (mounted)
        setState(() {
          demoEnabled = config['demoEnabled'] == true;
          passwordResetEnabled = config['passwordResetEnabled'] == true;
          routeEstimatesEnabled = config['routeEstimatesEnabled'] == true;
        });
    } catch (_) {
      // Authentication displays endpoint errors if the server is unavailable.
    }
  }

  Future<void> login(String path, Json details) async {
    await perform(() async {
      final session = await request(path, details);
      final profile = session['profile'] as Json;
      if (profile['role'] != widget.accountType.role) {
        token = session['token'] as String;
        try {
          await request('auth/logout', {});
        } finally {
          token = null;
        }
        throw Exception(
          'Use a ${widget.accountType.role} account to sign in to this app.',
        );
      }
      token = session['token'] as String;
      password.clear();
      confirmPassword.clear();
      if (path == 'auth/register') {
        pickupState = '';
        for (final field in [
          firstName,
          lastName,
          phone,
          pickupStreet,
          pickupUnit,
          pickupCity,
          pickupZip,
        ]) {
          field.clear();
        }
      }
      await refresh();
      if (!mounted) return;
      if (role == 'customer' && path != 'demo-session') {
        setState(() => usePaginatedDiscovery = true);
        unawaited(loadLaundryPage());
      }
      final reference = Uri.base.queryParameters['order'];
      final linked = rows(
        workspace,
        'orders',
      ).where((order) => order['id'] == reference).firstOrNull;
      if (linked != null && role == 'customer') {
        showOrder(linked['id']);
      } else if (linked != null && role == 'rider') {
        final jobs = rows(linked, 'jobs');
        final active = jobs
            .where(
              (job) => [
                'assigned',
                'to laundry',
                'in transit',
              ].contains(job['status']),
            )
            .firstOrNull;
        final open = jobs.where((job) => job['status'] == 'open').firstOrNull;
        final job = active ?? open ?? jobs.lastOrNull;
        if (job != null) setState(() => selectedJob = job['id']);
      }
      pollFailures = 0;
      schedulePoll();
    });
  }

  Future<bool> act(String action, [Json data = const {}]) => perform(() async {
    revision++;
    final next = await request('actions', {'action': action, ...data});
    if (mounted) {
      setState(() {
        workspace = next;
        cachedOrderTag = cachedOrderId = null;
      });
      schedulePoll();
      if (trackedJob != null && !hasActiveJob(trackedJob!)) stopTracking();
    }
  });

  @override
  void dispose() {
    timer?.cancel();
    trackingTimer?.cancel();
    lifecycle.dispose();
    client.close();
    identifier.dispose();
    password.dispose();
    laundrySearchTimer?.cancel();
    for (final field in [
      firstName,
      lastName,
      phone,
      pickupStreet,
      pickupUnit,
      pickupCity,
      pickupZip,
      confirmPassword,
    ]) {
      field.dispose();
    }
    super.dispose();
  }

  bool hasActiveJob(String id) => rows(workspace, 'orders').any(
    (order) => rows(order, 'jobs').any(
      (job) =>
          job['id'] == id &&
          ['assigned', 'to laundry', 'in transit'].contains(job['status']),
    ),
  );

  void stopTracking() {
    trackingTimer?.cancel();
    trackingTimer = null;
    final jobId = trackedJob;
    if (jobId == null || !mounted) return;
    setState(() => trackedJob = null);
    for (final order in rows(workspace, 'orders')) {
      if (rows(order, 'jobs').any((job) => job['id'] == jobId)) {
        unawaited(
          request('orders/${order['id']}/jobs/$jobId/location', {
            'stop': true,
          }).then<void>((_) {}, onError: (Object _) {}),
        );
        break;
      }
    }
  }

  Future<void> startTracking(Json order, Json job) async {
    await perform(() async {
      await requestLocationPermission();
      if (!mounted || !hasActiveJob(job['id'])) return;
      stopTracking();
      setState(() => trackedJob = job['id']);
      trackingTimer = Timer.periodic(
        const Duration(seconds: 15),
        (_) => reportLocation(order, job),
      );
      unawaited(reportLocation(order, job));
    });
  }

  Future<void> reportLocation(Json order, Json job) async {
    if (updatingLocation || trackedJob != job['id']) return;
    updatingLocation = true;
    try {
      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 10),
        ),
      );
      if (mounted && trackedJob == job['id'] && hasActiveJob(job['id'])) {
        await request('orders/${order['id']}/jobs/${job['id']}/location', {
          'lat': position.latitude,
          'lon': position.longitude,
          'accuracy': position.accuracy,
        });
      }
    } catch (_) {
      if (mounted && trackedJob == job['id']) {
        stopTracking();
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Location sharing stopped. Check your connection and try again.',
            ),
          ),
        );
      }
    } finally {
      updatingLocation = false;
    }
  }

  Future<bool> openMap(String path, Json query) => perform(() async {
    final uri = Uri.https('www.google.com', path, {
      'api': '1',
      for (final entry in query.entries) entry.key: entry.value.toString(),
    });
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      throw Exception('Could not open the map.');
    }
  });

  Future<bool> shareDocument(Json order, String kind) => perform(() async {
    final rect = context.findRenderObject() as RenderBox?;
    final origin = rect == null
        ? null
        : rect.localToGlobal(Offset.zero) & rect.size;
    final response = await client
        .get(
          Uri.parse("$endpoint/orders/${order['id']}/documents/$kind"),
          headers: {'Authorization': 'Bearer $token'},
        )
        .timeout(const Duration(seconds: 12));
    if (response.statusCode != 200)
      throw Exception('Could not download the document.');
    if (!mounted) return;
    await Share.shareXFiles(
      [XFile.fromData(response.bodyBytes, mimeType: 'application/pdf')],
      fileNameOverrides: ["${order['number']}-$kind.pdf"],
      sharePositionOrigin: origin,
    );
  });

  Future<String?> ask(String title, String field, {bool pin = false}) async {
    var value = '';
    return showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: TextField(
          autofocus: true,
          decoration: InputDecoration(labelText: field),
          keyboardType: pin ? TextInputType.number : null,
          maxLength: pin ? 6 : null,
          inputFormatters: pin
              ? [FilteringTextInputFormatter.digitsOnly]
              : null,
          onChanged: (input) => value = input,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () {
              if (pin && value.length != 6) return;
              Navigator.pop(context, value.trim());
            },
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
  }

  void book(Json shop, {Json? schedule, Json? template}) {
    final key = List.generate(
      16,
      (_) => random.nextInt(256).toRadixString(16).padLeft(2, '0'),
    ).join();
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (context) => Booking(
          shop: shop,
          schedule: schedule,
          template: template,
          deliveryFee: workspace['deliveryFee'] as int,
          addresses: (workspace['addresses'] as List? ?? []).cast<String>(),
          credit: workspace['balance'] as int,
          submit: (data) async {
            if (await act('place', {
              'shop': shop['id'],
              'requestId': key,
              if (schedule != null) 'schedule': schedule['id'],
              ...data,
            })) {
              if (context.mounted) Navigator.pop(context);
              if (mounted) {
                setState(() {
                  selectedShop = null;
                  tab = 1;
                  selectedOrder =
                      rows(workspace, 'orders')
                              .where((order) => order['requestId'] == key)
                              .firstOrNull?['id']
                          as String?;
                });
              }
              return true;
            }
            return false;
          },
        ),
      ),
    );
  }

  Widget panel(String title, List<Widget> body, {Color? color}) => Card(
    color: color,
    margin: const EdgeInsets.only(bottom: 12),
    child: Padding(
      padding: const EdgeInsets.all(18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          ...body,
        ],
      ),
    ),
  );

  void scheduleLaundrySearch() {
    if (!usePaginatedDiscovery) return;
    laundrySearchTimer?.cancel();
    laundrySearchRevision++;
    setState(() {
      loadingLaundries = true;
      laundrySearchError = null;
    });
    laundrySearchTimer = Timer(
      const Duration(milliseconds: 300),
      loadLaundryPage,
    );
  }

  Future<void> loadLaundryPage({int page = 0}) async {
    if (!mounted || token == null || !usePaginatedDiscovery) return;
    final currentToken = token;
    final currentSearch = ++laundrySearchRevision;
    setState(() {
      loadingLaundries = true;
      laundrySearchError = null;
    });
    final params = Uri(
      queryParameters: {
        'page': '$page',
        'size': '20',
        'q': query.trim(),
        if (serviceFilter != null) 'service': serviceFilter!,
        if (allShopLocations) ...{'state': '', 'area': '', 'zip': ''},
      },
    ).query;
    try {
      final result = await request('laundries?$params');
      if (mounted &&
          currentToken == token &&
          currentSearch == laundrySearchRevision) {
        setState(() {
          laundryPage = result;
          loadingLaundries = false;
        });
      }
    } on ApiRequestException catch (error) {
      if (mounted &&
          currentToken == token &&
          currentSearch == laundrySearchRevision) {
        setState(() {
          if (error.status == 404)
            usePaginatedDiscovery = false;
          else
            laundrySearchError = error.message;
          loadingLaundries = false;
        });
      }
    } catch (error) {
      if (mounted &&
          currentToken == token &&
          currentSearch == laundrySearchRevision) {
        setState(() {
          laundrySearchError = error.toString();
          loadingLaundries = false;
        });
      }
    }
  }

  void changeService(String? service) {
    setState(() => serviceFilter = service);
    scheduleLaundrySearch();
  }

  Iterable<Json> get discoveryShops => usePaginatedDiscovery
      ? rows(laundryPage ?? {}, 'laundries')
      : rows(
          workspace,
          'shops',
        ).where((shop) => shop['paused'] != true && matches(shop));

  bool matches(Json shop) {
    final services = rows(shop, 'services');
    if (serviceFilter != null &&
        !services.any((service) => service['name'] == serviceFilter)) {
      return false;
    }
    String normalize(String value) => value
        .toLowerCase()
        .replaceAll(RegExp(r'[^\p{L}\p{N}]+', unicode: true), ' ')
        .trim();
    final terms = normalize(query);
    if (terms.isEmpty) return true;
    final postalCode = normalize(shop['postalCode'] as String? ?? '');
    if (postalCode.replaceAll(' ', '') == terms.replaceAll(' ', '')) {
      return true;
    }
    final searchable = normalize(
      [
        shop['name'],
        shop['district'],
        shop['address'],
        shop['postalCode'],
        ...services.map((service) => service['name']),
      ].whereType<String>().join(' '),
    );
    return terms.split(' ').every(searchable.contains);
  }

  Future<void> editDiscoveryLocation() async {
    await perform(() async {
      final profile = await request('customer/profile');
      if (!mounted) return;
      final saved = profile['location'] as Json? ?? {};
      var city = saved['area'] as String? ?? '';
      var state = saved['state'] as String? ?? '';
      final form = GlobalKey<FormState>();
      final location = await showDialog<Json>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: const Text('Search location'),
          content: Form(
            key: form,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextFormField(
                  initialValue: city,
                  decoration: const InputDecoration(labelText: 'City or area'),
                  textInputAction: TextInputAction.next,
                  onChanged: (value) => city = value.trim(),
                  validator: (_) => city.isEmpty || city.length > 100
                      ? 'Enter a city or area'
                      : null,
                ),
                const SizedBox(height: 12),
                UsStateField(
                  initialState: state,
                  onChanged: (value) => state = value,
                ),
              ],
            ),
          ),
          scrollable: true,
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () {
                if (form.currentState?.validate() != true) return;
                Navigator.pop(dialogContext, {
                  'area': city,
                  'state': state,
                  if (city != saved['area'] || state != saved['state'])
                    'zip': '',
                });
              },
              child: const Text('Save location'),
            ),
          ],
        ),
      );
      if (location == null || !mounted) return;
      await request('customer/profile', {'location': location});
      if (!mounted) return;
      setState(() => allShopLocations = false);
      await loadLaundryPage();
    });
  }

  List<Widget> discover() {
    final location = laundryPage?['location'] as Json?;
    final area = location?['area'] as String? ?? '';
    final state = location?['state'] as String? ?? '';
    final locationLabel = [
      area,
      state,
    ].where((part) => part.isNotEmpty).join(', ');
    return [
      WorkspaceBanner(
        title: 'Find a laundry',
        subtitle: locationLabel.isEmpty
            ? 'Choose a laundry and book pickup and return delivery.'
            : 'Showing laundries in $locationLabel.',
        icon: Icons.local_laundry_service_outlined,
      ),
      if (usePaginatedDiscovery)
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            OutlinedButton.icon(
              onPressed: busy ? null : editDiscoveryLocation,
              icon: const Icon(Icons.location_on_outlined),
              label: Text(
                locationLabel.isEmpty && !allShopLocations
                    ? 'Set location'
                    : 'Change location',
              ),
            ),
            if (locationLabel.isNotEmpty || allShopLocations)
              FilterChip(
                label: const Text('All locations'),
                selected: allShopLocations,
                onSelected: (selected) {
                  setState(() {
                    allShopLocations = selected;
                    serviceFilter = null;
                  });
                  scheduleLaundrySearch();
                },
              ),
          ],
        ),
      const SizedBox(height: 14),
      if (rows(workspace, 'orders').any(isActiveOrder))
        ListTile(
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(18),
          ),
          tileColor: butter,
          leading: const Icon(Icons.schedule),
          title: Text(
            '${rows(workspace, 'orders').where(isActiveOrder).length} active orders',
          ),
          subtitle: const Text('Check your laundry’s progress'),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => setState(() => tab = 1),
        ),
      const SizedBox(height: 12),
      TextField(
        key: const ValueKey('laundry-search'),
        decoration: const InputDecoration(
          prefixIcon: Icon(Icons.search),
          labelText: 'Search by name, address, or postal code',
        ),
        onChanged: (value) {
          setState(() => query = value);
          scheduleLaundrySearch();
        },
      ),
      const SizedBox(height: 12),
      SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: ChoiceChip(
                label: const Text('All services'),
                selected: serviceFilter == null,
                onSelected: (_) => changeService(null),
              ),
            ),
            for (final name in {
              for (final shop in rows(workspace, 'shops'))
                if (shop['paused'] != true)
                  for (final service in rows(shop, 'services'))
                    service['name'] as String,
            })
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: Text(name),
                  selected: serviceFilter == name,
                  onSelected: (selected) =>
                      changeService(selected ? name : null),
                ),
              ),
          ],
        ),
      ),
      const SizedBox(height: 12),
      if (loadingLaundries) const LinearProgressIndicator(),
      if (laundrySearchError != null) ...[
        Text(laundrySearchError!),
        TextButton(
          onPressed: loadLaundryPage,
          child: const Text('Retry laundry search'),
        ),
      ],
      if (!loadingLaundries &&
          laundrySearchError == null &&
          discoveryShops.isEmpty)
        const Text('No matching laundries.'),
      if (!loadingLaundries && laundrySearchError == null)
        for (final shop in discoveryShops)
          panel(shop['name'], [
            Text(
              [shop['address'], shop['district']]
                  .whereType<String>()
                  .where((part) => part.isNotEmpty)
                  .join(' · '),
            ),
            if (shop['rating'] != null)
              Text(
                '${(shop['rating'] as num).toStringAsFixed(1)} / 5 · ${shop['reviewCount']} ratings',
              ),
            Text('${shop['turnaround']} turnaround'),
            const SizedBox(height: 10),
            FilledButton(
              onPressed: () => setState(() => selectedShop = shop['id']),
              child: const Text('View storefront'),
            ),
          ]),
      if (usePaginatedDiscovery &&
          laundryPage != null &&
          !loadingLaundries &&
          laundrySearchError == null)
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            TextButton(
              onPressed: (laundryPage!['page'] as int) > 0
                  ? () =>
                        loadLaundryPage(page: (laundryPage!['page'] as int) - 1)
                  : null,
              child: const Text('Previous'),
            ),
            Text('Page ${(laundryPage!['page'] as int) + 1}'),
            TextButton(
              onPressed: laundryPage!['hasNext'] == true
                  ? () =>
                        loadLaundryPage(page: (laundryPage!['page'] as int) + 1)
                  : null,
              child: const Text('Next'),
            ),
          ],
        ),
      OutlinedButton(
        onPressed: () async {
          final address = await ask('Save an address', 'Street address');
          if (address != null) await act('saveAddress', {'address': address});
        },
        child: const Text('Save an address'),
      ),
    ];
  }

  bool isActiveOrder(Json order) => ![
    'completed',
    'rejected',
    'cancelled',
    'failed pickup',
  ].contains(order['status']);

  String locationStatus(Json job) {
    final at = DateTime.tryParse(job['location']?['at'] as String? ?? '');
    if (at == null) return 'Waiting for the rider to share their location.';
    final stale = DateTime.now().difference(at) > const Duration(seconds: 90);
    return '${stale ? 'Last seen · location may be stale' : 'Location updated'} · ${localDate(at.toIso8601String())}';
  }

  Widget trackingMap(
    Json order,
    Json job, {
    required String heading,
    Widget? primary,
    List<Widget> secondary = const [],
    List<Widget> details = const [],
  }) {
    final stop = locationFrom(job['trackingTarget']);
    final rider = locationFrom(job['location']);
    final stopLabel = job['trackingStop'] as String? ?? 'Next stop';
    final updated = DateTime.tryParse(job['location']?['at'] as String? ?? '');
    final fresh =
        updated != null &&
        DateTime.now().difference(updated) <= const Duration(seconds: 90);
    final estimate = routeEstimates[job['id']];
    final estimatedAt = DateTime.tryParse(estimate?['at'] as String? ?? '');
    final showEstimate =
        fresh &&
        estimate?['stop'] == stopLabel &&
        estimatedAt != null &&
        DateTime.now().difference(estimatedAt) < const Duration(minutes: 2);
    final duration = showEstimate
        ? double.tryParse(
            (estimate?['duration'] as String? ?? '').replaceFirst(
              RegExp(r's$'),
              '',
            ),
          )
        : null;
    final address =
        (role == 'rider'
                ? job['destination']
                : switch (stopLabel) {
                    'Customer pickup' => order['address'],
                    'Customer return' =>
                      order['deliveryAddress'] ?? order['address'],
                    'Laundry' => order['shopAddress'],
                    _ => null,
                  })
            as String?;
    final light = ThemeData(
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xff00685f))
          .copyWith(primary: const Color(0xff00685f)),
      fontFamily: 'DM Sans',
      package: 'orbitals_mobile',
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (stop != null || rider != null)
          SizedBox(
            height: 300,
            child: TrackingViewport(
              key: ValueKey('${job['id']}:$stopLabel:${rider != null}'),
              stop: stop,
              stopLabel: stopLabel,
              rider: rider,
            ),
          ),
        Theme(
          data: light,
          child: Material(
            color: Colors.white,
            borderRadius: BorderRadius.circular(24),
            clipBehavior: Clip.antiAlias,
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    '${order['number']} · ${order['shopName']}',
                    style: light.textTheme.labelLarge,
                  ),
                  const SizedBox(height: 5),
                  Semantics(
                    header: true,
                    child: Text(heading, style: light.textTheme.headlineSmall),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Next stop · $stopLabel',
                    style: light.textTheme.titleSmall,
                  ),
                  if (address != null && address.isNotEmpty) Text(address),
                  const SizedBox(height: 6),
                  Semantics(
                    liveRegion: true,
                    child: Text(
                      locationStatus(job),
                      style: light.textTheme.bodySmall,
                    ),
                  ),
                  if (stop == null) const Text('No destination pin saved.'),
                  if (primary != null) ...[const SizedBox(height: 12), primary],
                  ...secondary,
                  if (stop != null && role == 'rider')
                    TextButton(
                      onPressed: () => openMap('/maps/dir/', {
                        'destination': '${stop.latitude},${stop.longitude}',
                      }),
                      child: const Text(
                        'Open road directions to the next stop',
                      ),
                    ),
                  if (duration != null)
                    Text(
                      'Estimated travel time · ${(duration / 60).ceil()} min · Google Maps',
                    ),
                  if (routeEstimatesEnabled && fresh && stop != null)
                    OutlinedButton(
                      onPressed: busy
                          ? null
                          : () => perform(() async {
                              final data = await request(
                                'orders/${order['id']}/jobs/${job['id']}/route',
                              );
                              if (mounted)
                                setState(
                                  () => routeEstimates[job['id']] = {
                                    ...data,
                                    'stop': stopLabel,
                                  },
                                );
                            }),
                      child: const Text('Get road ETA'),
                    ),
                  if (details.isNotEmpty)
                    ExpansionTile(
                      tilePadding: EdgeInsets.zero,
                      title: Text(
                        role == 'rider'
                            ? 'Job details and actions'
                            : 'Tracking details',
                      ),
                      children: details,
                    ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }

  Json? trackingJob(Json order) => rows(
    order,
    'jobs',
  ).where((job) => job['trackingStop'] != null).firstOrNull;

  Widget orderMap(Json order) {
    final pickup = locationFrom(order['pickupPin']);
    final delivery = locationFrom(order['deliveryPin']);
    if (pickup == null && delivery == null) return const SizedBox.shrink();
    return SizedBox(
      height: 214,
      child: HandoverMap(pickup: pickup, delivery: delivery),
    );
  }

  List<Widget> storefront() {
    final shop =
        rows(
          workspace,
          'shops',
        ).where((item) => item['id'] == selectedShop).firstOrNull ??
        rows(
          laundryPage ?? {},
          'laundries',
        ).where((item) => item['id'] == selectedShop).firstOrNull;
    if (shop == null) {
      return [
        panel('Laundry unavailable', [
          const Text('This laundry is no longer accepting bookings.'),
        ]),
      ];
    }
    return [
      LaundoraPhoto(
        asset: 'stack.jpg',
        title: shop['name'],
        subtitle: shop['address'] ?? '',
      ),
      panel('Shop details', [
        if ((shop['description'] as String?)?.isNotEmpty == true)
          Text(shop['description']),
        Text('Hours · ${shop['hours']}'),
        Text('Turnaround · ${shop['turnaround']}'),
        if (shop['rating'] != null)
          Text(
            '${(shop['rating'] as num).toStringAsFixed(1)} / 5 · ${shop['reviewCount']} ratings',
          ),
      ]),
      if (rows(shop, 'reviewSnippets').isNotEmpty)
        panel('Recent reviews', [
          for (final review in rows(shop, 'reviewSnippets'))
            ListTile(
              title: Text(review['comment']),
              trailing: Text('${review['rating']} / 5'),
            ),
        ]),
      panel('Services and prices', [
        for (final service in rows(shop, 'services'))
          ListTile(
            title: Text(service['name']),
            trailing: Text('${money(service['price'])} / ${service['unit']}'),
          ),
        FilledButton(
          onPressed: shop['paused'] == true || shop['bookable'] == false || busy
              ? null
              : () => book(shop),
          child: const Text('Book this laundry'),
        ),
      ]),
    ];
  }

  Future<void> saveSchedule(Json order) async {
    final period = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        title: const Text('Repeat this booking'),
        children: [
          for (final frequency in ['weekly', 'fortnightly', 'monthly'])
            SimpleDialogOption(
              onPressed: () => Navigator.pop(context, frequency),
              child: Text(frequency),
            ),
        ],
      ),
    );
    if (!mounted || period == null) return;
    final now = DateTime.now();
    final date = await showDatePicker(
      context: context,
      firstDate: now.add(const Duration(days: 1)),
      initialDate: now.add(const Duration(days: 7)),
      lastDate: now.add(const Duration(days: 365)),
    );
    if (!mounted || date == null) return;
    final time = await showTimePicker(
      context: context,
      initialTime: const TimeOfDay(hour: 10, minute: 0),
    );
    if (mounted && time != null) {
      await act('saveRecurring', {
        'order': order['id'],
        'frequency': period,
        'nextPickup': DateTime(
          date.year,
          date.month,
          date.day,
          time.hour,
          time.minute,
        ).toUtc().toIso8601String(),
      });
    }
  }

  void openRepeatBooking(Json schedule) {
    final shop = rows(
      workspace,
      'shops',
    ).where((shop) => shop['id'] == schedule['shop']).firstOrNull;
    final order = rows(
      workspace,
      'orders',
    ).where((order) => order['id'] == schedule['order']).firstOrNull;
    if (shop == null || order == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('This laundry is unavailable for repeat booking.'),
        ),
      );
      return;
    }
    book(shop, schedule: schedule, template: order);
  }

  Future<void> showEvidence(Json order, String phase) async {
    await perform(() async {
      final response = await client
          .get(
            Uri.parse('$endpoint/orders/${order['id']}/evidence/$phase'),
            headers: {'Authorization': 'Bearer $token'},
          )
          .timeout(const Duration(seconds: 12));
      if (response.statusCode != 200)
        throw Exception('Photo could not be loaded.');
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('$phase photo'),
          content: Image.memory(response.bodyBytes),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Close'),
            ),
          ],
        ),
      );
    });
  }

  List<Widget> customerOrders() {
    final orders = rows(workspace, 'orders');
    return [
      const WorkspaceBanner(
        title: 'My orders',
        subtitle: 'Track active orders and see your booking history.',
        icon: Icons.receipt_long_outlined,
      ),
      if (orders.isEmpty)
        panel('No orders yet', [
          const Text('Your orders appear here when you book a service.'),
          TextButton(
            onPressed: () => setState(() => tab = 0),
            child: const Text('Find a laundry'),
          ),
        ]),
      for (final active in [true, false])
        if (orders.any((order) => isActiveOrder(order) == active))
          panel(active ? 'Active orders' : 'Past orders', [
            for (final order in orders.where(
              (order) => isActiveOrder(order) == active,
            ))
              ListTile(
                title: Text('${order['number']} · ${order['shopName']}'),
                subtitle: Text('${order['status']} · ${money(order['total'])}'),
                trailing: trackingJob(order) != null
                    ? TextButton(
                        onPressed: () => showOrder(order['id']),
                        child: const Text('Track rider'),
                      )
                    : const Icon(Icons.chevron_right),
                onTap: () => showOrder(order['id']),
              ),
          ]),
      panel('Available booking credit', [
        Text(money(workspace['balance'] ?? 0)),
        if (rows(workspace, 'creditActivity').isEmpty)
          const Text('No credit activity yet.'),
        for (final entry in rows(workspace, 'creditActivity').reversed)
          ListTile(
            title: Text(
              entry['amount'] >= 0 ? 'Credit received' : 'Credit applied',
            ),
            subtitle: Text(localDate(entry['at'])),
            trailing: Text(money(entry['amount'])),
          ),
      ]),
      panel('Repeat bookings', [
        const Text(
          'Schedules are reminders. Review the current price and place each booking yourself.',
        ),
        if (rows(workspace, 'recurring').isEmpty)
          const Text('Create a schedule from a delivered or completed order.'),
        for (final schedule in rows(workspace, 'recurring')) ...[
          ListTile(
            title: Text(schedule['shopName']),
            subtitle: Text(
              '${schedule['frequency']} · ${localDate(schedule['nextPickup'])}',
            ),
            trailing: Switch(
              value: schedule['active'] == true,
              onChanged: busy
                  ? null
                  : (active) => act('toggleRecurring', {
                      'schedule': schedule['id'],
                      'active': active,
                    }),
            ),
          ),
          if (schedule['active'] == true)
            OutlinedButton(
              onPressed: busy ? null : () => openRepeatBooking(schedule),
              child: const Text('Review repeat booking'),
            ),
        ],
      ]),
    ];
  }

  void showOrder(String id) {
    setState(() {
      selectedOrder = id;
      orderFinish = false;
      tab = 1;
    });
    schedulePoll(immediate: true);
  }

  void showRiderJob(String id) {
    setState(() => selectedJob = id);
    schedulePoll(immediate: true);
  }

  List<Widget> customerHandoff(Json order) => [
    if (order['status'] == 'accepted' && order['pickupOtp'] != null)
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.pin_outlined),
        title: Text('Pickup PIN ${order['pickupOtp']}'),
        subtitle: const Text('Share this code when the rider arrives.'),
      ),
    if (order['status'] == 'out for delivery' && order['otp'] != null)
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.pin_outlined),
        title: Text('Delivery PIN ${order['otp']}'),
        subtitle: const Text('Share this PIN when you receive your clothes.'),
      ),
  ];

  List<Widget> customerOrderDetail() {
    final order = rows(
      workspace,
      'orders',
    ).where((item) => item['id'] == selectedOrder).firstOrNull;
    if (order == null)
      return [
        panel('Order unavailable', [
          const Text('Return to My orders and refresh.'),
        ]),
      ];
    if (orderFinish) return customerFinish(order);
    final activeJob = trackingJob(order);
    final handoff = customerHandoff(order);
    return [
      if (activeJob != null)
        trackingMap(
          order,
          activeJob,
          heading: switch (activeJob['trackingStop']) {
            'Customer pickup' => 'Rider on the way to pick up',
            'Customer return' => 'Laundry on the way back',
            'Laundry' when activeJob['leg'] == 'pickup' =>
              'On the way to the laundry',
            'Laundry' => 'Rider collecting from the laundry',
            _ => 'Live rider tracking',
          },
          primary: handoff.firstOrNull,
        ),
      if (activeJob != null) const SizedBox(height: 12),
      panel('${order['number']} · ${order['shopName']}', [
        Text('${order['status']} · ${money(order['total'])}'),
        Text('Pickup ${localDate(order['pickupAt'])}'),
        if (order['promisedDeliveryAt'] != null)
          Text('Expected delivery ${localDate(order['promisedDeliveryAt'])}'),
        for (final line in rows(order, 'items'))
          Text(
            '${line['quantity']} ${line['unit']} · ${line['name']}${line['tag'] == null ? '' : ' · ${line['tag']}'}',
          ),
        if (order['invoice'] != null) Text('Invoice ${order['invoice']}'),
        if (order['refunded'] > 0)
          Text('Refund credit ${money(order['refunded'])}'),
        Text('Pickup address · ${order['address']}'),
        if (order['deliveryAddress'] != null)
          Text('Return address · ${order['deliveryAddress']}'),
        if (activeJob == null) ...customerHandoff(order),
        if (activeJob == null) orderMap(order),
        for (final job in rows(order, 'jobs'))
          if (job['location'] != null &&
              !['done', 'cancelled'].contains(job['status']))
            OutlinedButton(
              onPressed: () => openMap('/maps/search/', {
                'query': "${job['location']['lat']},${job['location']['lon']}",
              }),
              child: Text(
                "View rider position · ${localDate(job['location']['at'])}",
              ),
            ),
        ExpansionTile(
          initiallyExpanded: activeJob == null,
          title: const Text('Order timeline'),
          children: [
            for (final event in rows(order, 'history'))
              ListTile(
                title: Text(event['status']),
                subtitle: Text(localDate(event['at'])),
              ),
          ],
        ),
        Wrap(
          spacing: 8,
          children: [
            OutlinedButton(
              onPressed: () => shareDocument(
                order,
                order['invoice'] == null ? 'estimate' : 'invoice',
              ),
              child: Text(
                order['invoice'] == null ? 'Share estimate' : 'Share invoice',
              ),
            ),
            OutlinedButton(
              onPressed: () => shareDocument(order, 'receipt'),
              child: const Text('Share receipt'),
            ),
            if (order['refunded'] > 0)
              OutlinedButton(
                onPressed: () => shareDocument(order, 'credit-notes'),
                child: const Text('Share credit notes'),
              ),
            if (['placed', 'accepted'].contains(order['status']))
              OutlinedButton(
                onPressed: () => act('cancel', {'id': order['id']}),
                child: const Text('Cancel order'),
              ),
            if ([
              'delivered',
              'completed',
              'disputed',
            ].contains(order['status']))
              FilledButton(
                onPressed: () => setState(() => orderFinish = true),
                child: Text(
                  order['status'] == 'delivered'
                      ? 'Review delivery'
                      : 'Review order',
                ),
              ),
            if (isActiveOrder(order) &&
                !['delivered', 'disputed'].contains(order['status']))
              OutlinedButton(
                onPressed: () => reportOrderIssue(order),
                child: const Text('Report an issue'),
              ),
          ],
        ),
      ]),
    ];
  }

  Future<void> reportOrderIssue(Json order) async {
    final reason = await ask('Report an issue', 'Describe what happened');
    if (reason != null && reason.isNotEmpty && mounted) {
      await act('issue', {'id': order['id'], 'reason': reason});
    }
  }

  List<Widget> customerFinish(Json order) => [
    panel('${order['number']} · ${order['shopName']}', [
      Text(
        order['status'] == 'disputed'
            ? 'Support is reviewing this order. Settlement is held until the dispute is resolved.'
            : order['status'] == 'completed'
            ? 'Order complete'
            : 'Check your garments before confirming receipt.',
      ),
      for (final issue in rows(order, 'issues'))
        Text(issue['resolution'] ?? issue['reason'] ?? 'Issue reported'),
      if (['delivered', 'completed'].contains(order['status']))
        OutlinedButton(
          onPressed: busy ? null : () => saveSchedule(order),
          child: const Text('Schedule a repeat booking'),
        ),
      if (order['status'] == 'delivered')
        FilledButton(
          onPressed: busy ? null : () => act('complete', {'id': order['id']}),
          child: const Text('Confirm receipt'),
        ),
      if (['delivered', 'disputed'].contains(order['status']))
        OutlinedButton(
          onPressed: busy ? null : () => reportOrderIssue(order),
          child: const Text('Report an issue'),
        ),
      if (['delivered', 'completed'].contains(order['status']) &&
          order['review'] == null)
        OutlinedButton(
          onPressed: busy ? null : () => reviewOrder(order),
          child: const Text('Rate your experience'),
        ),
    ]),
  ];

  Future<void> reviewOrder(Json order) async {
    var laundry = 5;
    var rider = 5;
    var comment = '';
    final review = await showDialog<Json>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, update) => AlertDialog(
          title: const Text('Rate your experience'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              for (final isLaundry in [true, false])
                ListTile(
                  title: Text(isLaundry ? 'Laundry' : 'Return rider'),
                  trailing: DropdownButton<int>(
                    value: isLaundry ? laundry : rider,
                    items: [
                      for (var score = 1; score <= 5; score++)
                        DropdownMenuItem(
                          value: score,
                          child: Text('$score / 5'),
                        ),
                    ],
                    onChanged: (score) => update(() {
                      if (isLaundry) {
                        laundry = score!;
                      } else {
                        rider = score!;
                      }
                    }),
                  ),
                ),
              TextField(
                onChanged: (value) => comment = value,
                decoration: const InputDecoration(
                  labelText: 'Comment (optional)',
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, {
                'business': laundry,
                'rider': rider,
                'comment': comment,
              }),
              child: const Text('Submit review'),
            ),
          ],
        ),
      ),
    );
    if (review != null && mounted)
      await act('review', {'id': order['id'], ...review});
  }

  List<Widget> riderJobs() {
    final rider = workspace['rider'] as Json;
    final allowed =
        rider['verificationStatus'] != 'suspended' &&
        (rider['verified'] == true || workspace['pilotDispatch'] == true);
    if (!allowed) {
      final suspended = rider['verificationStatus'] == 'suspended';
      return [
        WorkspaceBanner(
          title: suspended ? 'Account suspended' : 'Verification pending',
          subtitle: suspended ? 'Contact platform support about your account.' : 'Laundora will review your rider application before you can go online.',
          icon: suspended ? Icons.lock_outline : Icons.verified_user_outlined,
        ),
        OutlinedButton(
          onPressed: busy ? null : () => perform(refresh),
          child: const Text('Check status'),
        ),
      ];
    }
    final areas = rows(workspace, 'shops')
        .map((shop) => shop['district'] as String?)
        .whereType<String>()
        .where((area) => area.isNotEmpty)
        .toSet()
        .toList();
    final savedArea = rider['serviceArea'] as String?;
    final serviceState = rider['serviceState'] as String?;
    final fixedServiceArea = (serviceState ?? '').isNotEmpty;
    final area = fixedServiceArea || areas.contains(savedArea)
        ? savedArea
        : areas.length == 1
        ? areas.single
        : null;
    final assignments = riderTasks('My assignments').toList();
    final opportunities = riderTasks('Open jobs').toList();
    final completed = riderTasks('Completed legs').toList();
    final queue = switch (riderQueue) {
      'My assignments' => assignments,
      'Completed legs' => completed,
      _ => opportunities,
    };
    return [
      WorkspaceBanner(
        title: 'Rider dashboard',
        subtitle: rider['available'] == true
            ? 'Online · ${fixedServiceArea ? '$savedArea, $serviceState' : savedArea ?? 'All eligible service areas'}'
            : 'Offline · Go online to see eligible jobs.',
        icon: Icons.pedal_bike_outlined,
      ),
      const SizedBox(height: 12),
      Row(
        children: [
          Expanded(
            child: riderMetric(
              'Active',
              assignments.length.toString(),
              Icons.route_outlined,
              () => setState(() => riderQueue = 'My assignments'),
            ),
          ),
          Expanded(
            child: riderMetric(
              'Open',
              opportunities.length.toString(),
              Icons.inbox_outlined,
              () => setState(() => riderQueue = 'Open jobs'),
            ),
          ),
          Expanded(
            child: riderMetric(
              'Completed',
              completed.length.toString(),
              Icons.check_circle_outline,
              () => setState(() => riderQueue = 'Completed legs'),
            ),
          ),
        ],
      ),
      if (assignments.isNotEmpty)
        panel('Continue an assignment', [
          for (final (order, job) in assignments)
            ListTile(
              leading: const Icon(Icons.route_outlined),
              title: Text(
                '${order['number']} · ${job['leg'] == 'pickup' ? 'Pickup' : 'Return'}',
              ),
              subtitle: Text(riderNextAction(job)),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => showRiderJob(job['id'] as String),
            ),
        ]),
      SwitchListTile(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
        tileColor: butter,
        title: Text(
          allowed ? 'Available for jobs' : 'Awaiting verification or suspended',
        ),
        value: allowed && rider['available'] == true,
        onChanged: busy || !allowed || (areas.length > 1 && area == null)
            ? null
            : (value) => act('availability', {
                'available': value,
                if (area != null) 'serviceArea': area,
              }),
      ),
      if (fixedServiceArea && allowed)
        ListTile(
          leading: const Icon(Icons.location_on_outlined),
          title: const Text('Registered service area'),
          subtitle: Text('$savedArea, $serviceState'),
        ),
      if (!fixedServiceArea && areas.isNotEmpty && allowed)
        ListTile(
          title: const Text('Service area'),
          trailing: DropdownButton<String>(
            value: area,
            hint: const Text('Select area'),
            items: areas
                .map((area) => DropdownMenuItem(value: area, child: Text(area)))
                .toList(),
            onChanged: busy
                ? null
                : (value) => act('availability', {
                    'available': rider['available'] == true,
                    'serviceArea': value,
                  }),
          ),
        ),
      panel('Jobs', [
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            for (final name in [
              'Open jobs',
              'My assignments',
              'Completed legs',
            ])
              ChoiceChip(
                label: Text(name),
                selected: riderQueue == name,
                onSelected: (_) => setState(() => riderQueue = name),
              ),
          ],
        ),
        const SizedBox(height: 8),
        if (queue.isEmpty)
          ListTile(
            leading: const Icon(Icons.inbox_outlined),
            title: Text(
              riderQueue == 'Open jobs' ? 'No open jobs' : 'Nothing here yet',
            ),
            subtitle: Text(
              rider['available'] != true && riderQueue == 'Open jobs'
                  ? 'Go online to see eligible jobs.'
                  : 'Jobs appear here as the order progresses.',
            ),
          ),
        for (final (order, job) in queue)
          ListTile(
            leading: Icon(
              job['leg'] == 'pickup'
                  ? Icons.inventory_2_outlined
                  : Icons.local_shipping_outlined,
            ),
            title: Text(
              "${job['leg'] == 'pickup' ? 'Pickup' : 'Return'} · ${order['number']}",
            ),
            subtitle: Text("${order['shopName']} · ${riderNextAction(job)}"),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => showRiderJob(job['id'] as String),
          ),
      ]),
    ];
  }

  Widget riderMetric(
    String label,
    String value,
    IconData icon,
    VoidCallback onTap,
  ) => Card(
    child: InkWell(
      borderRadius: BorderRadius.circular(16),
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
        child: Column(
          children: [
            Icon(icon),
            Text(value, style: Theme.of(context).textTheme.titleLarge),
            Text(label, textAlign: TextAlign.center),
          ],
        ),
      ),
    ),
  );

  String riderNextAction(Json job) => switch (job['status']) {
    'open' => 'Available to claim',
    'assigned' when job['arrivedAt'] == null => 'Go to the pickup point',
    'assigned' =>
      job['leg'] == 'pickup'
          ? 'Verify customer pickup code'
          : 'Collect from laundry',
    'to laundry' => 'Verify drop-off with the laundry',
    'in transit' => 'Verify delivery with the customer',
    'done' => 'Handover complete',
    _ => 'Check assignment status',
  };

  Iterable<(Json, Json)> riderTasks(String group) sync* {
    for (final order in rows(workspace, 'orders')) {
      for (final job in rows(order, 'jobs')) {
        final status = job['status'];
        if (switch (group) {
          'Open jobs' => status == 'open',
          'Completed legs' => status == 'done',
          _ => ['assigned', 'to laundry', 'in transit'].contains(status),
        })
          yield (order, job);
      }
    }
  }

  List<Widget> riderJobDetail() {
    for (final group in ['Open jobs', 'My assignments', 'Completed legs']) {
      for (final (order, job) in riderTasks(group)) {
        if (job['id'] != selectedJob) continue;
        final status = job['status'];
        final pickup = job['leg'] == 'pickup';
        final title = switch (status) {
          'open' => 'Job details',
          'assigned' when job['arrivedAt'] == null => 'Arrive for handover',
          'assigned' =>
            pickup ? 'Confirm customer pickup' : 'Collect from laundry',
          'to laundry' => 'Laundry drop-off',
          'in transit' => 'Return delivery',
          _ => 'Leg completed',
        };
        final actions = jobButtons(order, job);
        if (job['trackingStop'] != null) {
          final primary = actions.whereType<FilledButton>().firstOrNull;
          return [
            trackingMap(
              order,
              job,
              heading: title,
              primary: primary == null
                  ? null
                  : SizedBox(height: 48, child: primary),
              secondary: [
                if (status == 'assigned') deadlineNotice(job),
                shareLocationButton(order, job),
              ],
              details: [
                if (pickup)
                  Text('Scheduled pickup · ${localDate(order['pickupAt'])}'),
                if ((order['shopAddress'] as String?)?.isNotEmpty == true)
                  Text('Laundry · ${order['shopAddress']}'),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final action in actions)
                      if (action != primary) action,
                  ],
                ),
              ],
            ),
          ];
        }
        return [
          WorkspaceBanner(
            title: title,
            subtitle: "${order['number']} · ${order['shopName']}",
            icon: Icons.route_outlined,
          ),
          panel(pickup ? 'Pickup leg' : 'Return leg', [
            Text(
              'Next · ${riderNextAction(job)}',
              style: Theme.of(context).textTheme.titleSmall,
            ),
            if (status == 'assigned') deadlineNotice(job),
            Text(
              "${order['serviceArea'] ?? 'Service area'} · ${job['status']}",
            ),
            if (pickup)
              Text('Scheduled pickup · ${localDate(order['pickupAt'])}'),
            if (job['destination'] != null)
              Text('Destination · ${job['destination']}'),
            if ((order['shopAddress'] as String?)?.isNotEmpty == true)
              Text('Laundry · ${order['shopAddress']}'),
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: actions),
          ]),
        ];
      }
    }
    return [
      panel('Assignment unavailable', [
        const Text(
          'The job may have expired or another rider claimed it. Return to Jobs for the current list.',
        ),
      ]),
    ];
  }

  Widget deadlineNotice(Json job) {
    final arrived = job['arrivedAt'] != null;
    final value = job[arrived ? 'waitDeadline' : 'arrivalDeadline'] as String?;
    final deadline = value == null ? null : DateTime.tryParse(value);
    if (deadline == null) return const SizedBox.shrink();
    final seconds = deadline.difference(DateTime.now()).inSeconds;
    final left = seconds > 0
        ? '${seconds ~/ 60}m ${seconds % 60}s left'
        : 'Deadline passed · refresh to check assignment';
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: const Icon(Icons.timer_outlined),
      title: Text(
        arrived
            ? 'Handover by ${localDate(value!)}'
            : 'Arrive by ${localDate(value!)}',
      ),
      subtitle: Text(left),
    );
  }

  Widget shareLocationButton(Json order, Json job) => OutlinedButton(
    onPressed: busy
        ? null
        : trackedJob == job['id']
        ? stopTracking
        : () => startTracking(order, job),
    child: Text(
      trackedJob == job['id'] ? 'Stop location sharing' : 'Share live location',
    ),
  );

  List<Widget> jobButtons(Json order, Json job) {
    final data = {'id': order['id'], 'job': job['id']};
    return [
      if (job['status'] == 'open')
        FilledButton(
          onPressed: busy || connectionDelayed
              ? null
              : () async {
                  if (!await act('claim', data) && mounted)
                    await perform(refresh);
                },
          child: Text(busy ? 'Claiming…' : 'Claim this job'),
        ),
      if (job['status'] == 'assigned' && job['arrivedAt'] == null)
        FilledButton(
          onPressed: busy ? null : () => act('arrive', data),
          child: const Text('I’ve arrived'),
        ),
      if (job['status'] == 'assigned' &&
          job['leg'] == 'pickup' &&
          job['arrivedAt'] != null) ...[
        FilledButton(
          onPressed: () async {
            final proof = await ask(
              'Confirm pickup',
              'Customer pickup PIN',
              pin: true,
            );
            if (proof != null) await act('pickup', {...data, 'proof': proof});
          },
          child: const Text('Confirm pickup'),
        ),
        OutlinedButton(
          onPressed: () async {
            final proof = await ask('Report failed pickup', 'Reason');
            if (proof != null)
              await act('failPickup', {...data, 'proof': proof});
          },
          child: const Text('Report failed pickup'),
        ),
      ],
      if (job['status'] == 'to laundry')
        FilledButton(
          onPressed: busy
              ? null
              : () async {
                  final proof = await ask(
                    'Verify laundry drop-off',
                    'Laundry receiving PIN',
                    pin: true,
                  );
                  if (proof != null && proof.isNotEmpty && mounted) {
                    await act('dropAtLaundry', {...data, 'proof': proof});
                  }
                },
          child: const Text('Confirm drop-off at laundry'),
        ),
      if (job['status'] == 'assigned' &&
          job['leg'] == 'delivery' &&
          job['arrivedAt'] != null)
        FilledButton(
          onPressed: busy
              ? null
              : () async {
                  final proof = await ask(
                    'Collect from laundry',
                    'Laundry collection PIN',
                    pin: true,
                  );
                  if (proof != null && mounted) {
                    await act('dispatch', {...data, 'proof': proof});
                  }
                },
          child: const Text('Collect from laundry'),
        ),
      if (job['status'] == 'in transit')
        FilledButton(
          onPressed: () async {
            final proof = await ask(
              'Verify delivery',
              'Customer delivery PIN',
              pin: true,
            );
            if (proof != null) await act('deliver', {...data, 'proof': proof});
          },
          child: const Text('Confirm delivery'),
        ),
      if (['to laundry', 'in transit'].contains(job['status']))
        OutlinedButton(
          onPressed: busy
              ? null
              : () async {
                  final reason = await ask(
                    'Report a custody concern',
                    'Tell back office what happened',
                  );
                  if (reason != null &&
                      reason.isNotEmpty &&
                      mounted &&
                      await act('escalateCustody', {
                        ...data,
                        'reason': reason,
                      }) &&
                      mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text(
                          'Back office has been notified. Keep the garments in your custody.',
                        ),
                      ),
                    );
                  }
                },
          child: const Text('Report a problem'),
        ),
      if (['assigned', 'to laundry', 'in transit'].contains(job['status'])) ...[
        if (job['destination'] != null &&
            (job['leg'] == 'pickup' && job['status'] == 'assigned' ||
                job['status'] == 'in transit'))
          OutlinedButton(
            onPressed: () =>
                openMap('/maps/dir/', {'destination': job['destination']}),
            child: const Text('Directions to customer'),
          ),
        if ((order['shopAddress'] as String?)?.isNotEmpty == true)
          OutlinedButton(
            onPressed: () =>
                openMap('/maps/dir/', {'destination': order['shopAddress']}),
            child: const Text('Directions to laundry'),
          ),
      ],
    ];
  }

  Future<void> emailSettings() async {
    await perform(() async {
      final settings = await request('auth/email');
      if (!mounted) return;
      if (settings['available'] != true) {
        throw Exception('Email updates are unavailable for this account.');
      }
      final action = await showDialog<String>(
        context: context,
        builder: (context) => SimpleDialog(
          title: const Text('Email updates'),
          children: [
            if (settings['verified'] != true) ...[
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, 'request'),
                child: const Text('Send verification code'),
              ),
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, 'confirm'),
                child: const Text('Enter verification code'),
              ),
            ] else
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, 'updates'),
                child: Text(
                  settings['updates'] == true
                      ? 'Turn off email updates'
                      : 'Turn on email updates',
                ),
              ),
          ],
        ),
      );
      if (!mounted || action == null) return;
      final data = <String, dynamic>{'action': action};
      if (action == 'confirm') {
        final code = await ask('Verify email', 'Code');
        if (code == null) return;
        data['code'] = code;
      }
      if (action == 'updates') data['enabled'] = settings['updates'] != true;
      await request('auth/email', data);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              action == 'request'
                  ? 'Verification code queued.'
                  : 'Email settings saved.',
            ),
          ),
        );
      }
    });
  }

  List<Widget> updates() => [
    const WorkspaceBanner(
      title: 'Updates',
      subtitle: 'Order, assignment and account notifications.',
      icon: Icons.notifications_outlined,
    ),
    OutlinedButton(
      onPressed: busy ? null : emailSettings,
      child: const Text('Email settings'),
    ),
    if (rows(workspace, 'notices').isEmpty) const Text('No updates yet.'),
    if (rows(workspace, 'notices').any((row) => row['read'] != true))
      OutlinedButton(
        onPressed: () => act('readNotices'),
        child: const Text('Mark all as read'),
      ),
    for (final row in rows(workspace, 'notices'))
      ListTile(
        onTap: () {
          final order = rows(
            workspace,
            'orders',
          ).where((item) => item['id'] == row['reference']).firstOrNull;
          if (order == null) return;
          if (role == 'customer') {
            showOrder(order['id']);
          } else {
            final job = rows(order, 'jobs').firstOrNull;
            if (job != null)
              setState(() {
                selectedJob = job['id'];
                tab = 0;
              });
          }
        },
        leading: Icon(
          row['read'] == true
              ? Icons.notifications_none
              : Icons.notifications_active_outlined,
        ),
        title: Text(row['message']),
        subtitle: Text(localDate(row['at'])),
      ),
  ];

  List<Widget> earnings() => [
    const WorkspaceBanner(
      title: 'Earnings',
      subtitle: 'Delivery credits and simulated payouts.',
      icon: Icons.account_balance_wallet_outlined,
    ),
    panel('Available earnings', [
      Text(
        money(workspace['balance']),
        style: Theme.of(context).textTheme.headlineMedium,
      ),
      FilledButton(
        onPressed: workspace['balance'] > 0 ? () => act('withdraw') : null,
        child: const Text('Request demo payout'),
      ),
    ]),
    panel('Delivery earnings', [
      for (final leg in rows(workspace, 'unsettledLegs'))
        ListTile(
          title: Text('${leg['order']} · ${leg['leg']}'),
          subtitle: Text(
            leg['status'] == 'held' ? 'Held · dispute' : 'Pending settlement',
          ),
          trailing: Text(money(leg['amount'])),
        ),
      for (final leg in rows(workspace, 'settledLegs').reversed)
        ListTile(
          title: Text('${leg['order']} · ${leg['leg']}'),
          subtitle: const Text('Settled'),
          trailing: Text(money(leg['amount'])),
        ),
      if (rows(workspace, 'earnings').isEmpty &&
          rows(workspace, 'unsettledLegs').isEmpty)
        const Text('Delivery earnings will appear here.'),
      for (final entry in rows(workspace, 'earnings').reversed.where(
        (entry) => !rows(workspace, 'orders').any(
          (order) =>
              order['id'] == entry['reference'] &&
              rows(
                workspace,
                'settledLegs',
              ).any((leg) => leg['order'] == order['number']),
        ),
      ))
        ListTile(
          title: Text(money(entry['amount'])),
          subtitle: Text('Settled · ${localDate(entry['at'])}'),
          trailing: const Icon(Icons.check_circle_outline),
        ),
    ]),
    if (rows(workspace, 'payouts').isNotEmpty) const Text('Payout requests'),
    for (final payout in rows(workspace, 'payouts'))
      ListTile(
        title: Text(money(payout['amount'])),
        subtitle: Text('${payout['status']} · ${localDate(payout['at'])}'),
      ),
  ];

  Future<void> signOut() async {
    timer?.cancel();
    stopTracking();
    await perform(() async {
      try {
        await request('auth/logout', {});
      } finally {
        if (mounted) {
          setState(() {
            workspace = {};
            token = null;
            tab = 0;
            query = '';
            serviceFilter = null;
            allShopLocations = false;
            usePaginatedDiscovery = false;
            laundryPage = null;
            laundrySearchError = null;
            loadingLaundries = false;
            laundrySearchTimer?.cancel();
            laundrySearchRevision++;
            selectedShop = selectedOrder = selectedJob = null;
            orderFinish = false;
            riderQueue = 'Open jobs';
            lastSync = null;
            routeEstimates.clear();
            cachedOrderTag = cachedOrderId = null;
            connectionDelayed = false;
          });
        }
      }
    });
  }

  Future<void> resetPassword() async {
    final address = await ask('Reset password', 'Account email');
    if (!mounted || address == null || address.isEmpty) return;
    final sent = await perform(() async {
      await request('auth/password-reset/request', {'email': address});
    });
    if (!mounted || !sent) return;
    var code = '';
    var next = '';
    final details = await showDialog<Json>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Enter reset code'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'If the account exists, a reset code will arrive by email.',
            ),
            TextField(
              autofillHints: const [AutofillHints.oneTimeCode],
              decoration: const InputDecoration(labelText: 'Reset code'),
              onChanged: (value) => code = value,
            ),
            TextField(
              obscureText: true,
              autofillHints: const [AutofillHints.newPassword],
              decoration: const InputDecoration(labelText: 'New password'),
              onChanged: (value) => next = value,
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, {
              'email': address,
              'code': code.trim(),
              'password': next,
            }),
            child: const Text('Reset password'),
          ),
        ],
      ),
    );
    if (!mounted || details == null) return;
    if (await perform(() async {
          await request('auth/password-reset/confirm', details);
        }) &&
        mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Password reset. Sign in with your new password.'),
        ),
      );
    }
  }

  void submitAuth() {
    if (busy || authForm.currentState?.validate() != true) return;
    login(registering ? 'auth/register' : 'auth/login', {
      'password': password.text,
      if (registering) ...{
        'email': identifier.text.trim(),
        'role': widget.accountType.role,
        'firstName': firstName.text.trim(),
        'lastName': lastName.text.trim(),
        'phone': phone.text.trim(),
        'confirmPassword': confirmPassword.text,
        'location': {
          'street': pickupStreet.text.trim(),
          'unit': pickupUnit.text.trim(),
          'city': pickupCity.text.trim(),
          'state': pickupState,
          'zip': pickupZip.text.trim(),
        },
      } else ...{
        'username': identifier.text.trim(),
        'expectedRole': widget.accountType.role,
      },
    });
  }

  Widget signupField(
    TextEditingController controller,
    String label, {
    String? autofill,
    TextInputType? keyboard,
    String? example,
    String? Function(String)? check,
    bool optional = false,
    int maxLength = 80,
  }) => Padding(
    padding: const EdgeInsets.only(bottom: 10),
    child: TextFormField(
      controller: controller,
      keyboardType: keyboard,
      autofillHints: autofill == null ? null : [autofill],
      textInputAction: TextInputAction.next,
      maxLength: maxLength,
      decoration: InputDecoration(
        labelText: label,
        hintText: example,
        counterText: '',
      ),
      validator: (value) {
        final text = value?.trim() ?? '';
        if (text.isEmpty && !optional) return 'Required';
        return check?.call(text);
      },
    ),
  );

  Widget signIn() {
    final customer = widget.accountType == MobileAccount.customer;
    final heading = registering
        ? 'Create your account'
        : customer
        ? 'Welcome back'
        : 'Rider sign-in';
    final subtitle = registering
        ? (customer
              ? 'Book laundry pickup and delivery.'
              : 'Get started with laundry pickup and delivery jobs.')
        : (customer
              ? 'Sign in to book and track your laundry.'
              : 'Sign in to manage your jobs and deliveries.');
    const fieldBorder = OutlineInputBorder(
      borderRadius: BorderRadius.all(Radius.circular(13)),
      borderSide: BorderSide(color: Color(0xffd8e5e8)),
    );
    final authTheme = ThemeData(
      colorScheme: ColorScheme.fromSeed(
        seedColor: const Color(0xff007268),
        brightness: Brightness.light,
      ).copyWith(primary: const Color(0xff00685f)),
      fontFamily: 'DM Sans',
      package: 'orbitals_mobile',
      inputDecorationTheme: const InputDecorationTheme(
        filled: true,
        fillColor: Color(0xfff4f8f9),
        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: fieldBorder,
        enabledBorder: fieldBorder,
      ),
    );
    return Scaffold(
      backgroundColor: paper,
      body: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 490),
            child: ListView(
              shrinkWrap: true,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
              children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(28),
                  child: Theme(
                    data: authTheme,
                    child: Stack(
                      children: [
                        Positioned(
                          top: 0,
                          left: 0,
                          right: 0,
                          height: 182,
                          child: Image.asset(
                            customer
                                ? 'assets/laundora/stack.jpg'
                                : 'assets/laundora/rider-auth.png',
                            package: 'orbitals_mobile',
                            fit: BoxFit.cover,
                            alignment: Alignment.center,
                            excludeFromSemantics: true,
                          ),
                        ),
                        Container(
                          margin: const EdgeInsets.only(top: 158),
                          padding: const EdgeInsets.fromLTRB(24, 42, 24, 18),
                          decoration: const BoxDecoration(
                            color: Colors.white,
                            borderRadius: BorderRadius.vertical(
                              top: Radius.circular(26),
                            ),
                          ),
                          child: AutofillGroup(
                            child: Form(
                              key: authForm,
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Semantics(
                                    header: true,
                                    child: Text(
                                      heading,
                                      textAlign: TextAlign.center,
                                      style: const TextStyle(
                                        fontSize: 28,
                                        height: 1.12,
                                        fontWeight: FontWeight.w800,
                                        color: Color(0xff14243a),
                                        letterSpacing: -.7,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(height: 7),
                                  Text(
                                    subtitle,
                                    textAlign: TextAlign.center,
                                    style: const TextStyle(
                                      color: Color(0xff4e6274),
                                    ),
                                  ),
                                  const SizedBox(height: 22),
                                  if (registering) ...[
                                    signupField(
                                      firstName,
                                      'First name',
                                      autofill: AutofillHints.givenName,
                                    ),
                                    signupField(
                                      lastName,
                                      'Last name',
                                      autofill: AutofillHints.familyName,
                                    ),
                                  ],
                                  TextFormField(
                                    controller: identifier,
                                    keyboardType: registering
                                        ? TextInputType.emailAddress
                                        : TextInputType.text,
                                    textInputAction: TextInputAction.next,
                                    autofillHints: [
                                      registering
                                          ? AutofillHints.email
                                          : AutofillHints.username,
                                    ],
                                    decoration: InputDecoration(
                                      labelText: registering
                                          ? 'Email'
                                          : 'Email or username',
                                    ),
                                    validator: (value) {
                                      final input = value?.trim() ?? '';
                                      if (registering)
                                        return input.contains('@')
                                            ? null
                                            : 'Enter an email address';
                                      return input.isEmpty
                                          ? 'Enter your email or username'
                                          : null;
                                    },
                                  ),
                                  const SizedBox(height: 10),
                                  if (registering) ...[
                                    signupField(
                                      phone,
                                      'Phone number',
                                      autofill: AutofillHints.telephoneNumber,
                                      keyboard: TextInputType.phone,
                                      maxLength: 40,
                                      check: (value) =>
                                          RegExp(r'^\+?[0-9]{7,15}$').hasMatch(
                                            value.replaceAll(
                                              RegExp(r'[ ().-]'),
                                              '',
                                            ),
                                          )
                                          ? null
                                          : 'Enter a valid phone number',
                                    ),
                                    const SizedBox(height: 8),
                                    Text(
                                      customer
                                          ? 'Pickup address'
                                          : 'Address and service area',
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                    const SizedBox(height: 8),
                                    signupField(
                                      pickupStreet,
                                      'Street address',
                                      autofill:
                                          AutofillHints.streetAddressLine1,
                                      maxLength: 120,
                                      check: (value) => value.length < 5
                                          ? 'Enter the street and building number'
                                          : null,
                                    ),
                                    signupField(
                                      pickupUnit,
                                      'Apartment or unit (optional)',
                                      autofill:
                                          AutofillHints.streetAddressLine2,
                                      optional: true,
                                      maxLength: 45,
                                    ),
                                    signupField(
                                      pickupCity,
                                      'City',
                                      autofill: AutofillHints.addressCity,
                                      maxLength: 90,
                                    ),
                                    Row(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Expanded(
                                          flex: 2,
                                          child: Padding(
                                            padding: const EdgeInsets.only(
                                              bottom: 10,
                                            ),
                                            child: UsStateField(
                                              initialState: pickupState,
                                              onChanged: (value) =>
                                                  pickupState = value,
                                            ),
                                          ),
                                        ),
                                        const SizedBox(width: 10),
                                        Expanded(
                                          child: signupField(
                                            pickupZip,
                                            'ZIP code',
                                            autofill: AutofillHints.postalCode,
                                            keyboard:
                                                const TextInputType.numberWithOptions(
                                                  signed: true,
                                                ),
                                            maxLength: 10,
                                            check: (value) =>
                                                RegExp(
                                                  r'^[0-9]{5}(-[0-9]{4})?$',
                                                ).hasMatch(value)
                                                ? null
                                                : 'Enter a valid ZIP',
                                          ),
                                        ),
                                      ],
                                    ),
                                  ],
                                  TextFormField(
                                    controller: password,
                                    obscureText: !authPasswordVisible,
                                    autofillHints: [
                                      registering
                                          ? AutofillHints.newPassword
                                          : AutofillHints.password,
                                    ],
                                    textInputAction: registering
                                        ? TextInputAction.next
                                        : TextInputAction.done,
                                    onFieldSubmitted: registering
                                        ? null
                                        : (_) => submitAuth(),
                                    decoration: InputDecoration(
                                      labelText: 'Password',
                                      helperText: registering
                                          ? '12+ characters, a capital, lowercase, number and symbol'
                                          : null,
                                      helperMaxLines: 2,
                                      suffixIcon: IconButton(
                                        tooltip: authPasswordVisible
                                            ? 'Hide password'
                                            : 'Show password',
                                        icon: Icon(
                                          authPasswordVisible
                                              ? Icons.visibility_off_outlined
                                              : Icons.visibility_outlined,
                                        ),
                                        onPressed: () => setState(
                                          () => authPasswordVisible =
                                              !authPasswordVisible,
                                        ),
                                      ),
                                    ),
                                    validator: (value) {
                                      if (value == null || value.isEmpty)
                                        return 'Enter your password';
                                      if (registering && value.length < 12)
                                        return 'Enter at least 12 characters';
                                      if (registering &&
                                          customer &&
                                          ![
                                            r'[A-Z]',
                                            r'[a-z]',
                                            r'[0-9]',
                                            r'[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]',
                                          ].every(
                                            (pattern) =>
                                                RegExp(pattern).hasMatch(value),
                                          ))
                                        return 'Use uppercase, lowercase, a number and a symbol';
                                      return null;
                                    },
                                  ),
                                  if (registering) ...[
                                    const SizedBox(height: 10),
                                    TextFormField(
                                      controller: confirmPassword,
                                      obscureText: !authPasswordVisible,
                                      autofillHints: const [
                                        AutofillHints.newPassword,
                                      ],
                                      textInputAction: TextInputAction.done,
                                      onFieldSubmitted: (_) => submitAuth(),
                                      decoration: const InputDecoration(
                                        labelText: 'Confirm password',
                                      ),
                                      validator: (value) =>
                                          value != password.text
                                          ? 'Passwords must match'
                                          : null,
                                    ),
                                  ],
                                  if (passwordResetEnabled && !registering)
                                    Align(
                                      alignment: Alignment.centerRight,
                                      child: TextButton(
                                        onPressed: busy ? null : resetPassword,
                                        child: const Text('Forgot password?'),
                                      ),
                                    )
                                  else
                                    const SizedBox(height: 16),
                                  FilledButton(
                                    style: FilledButton.styleFrom(
                                      minimumSize: const Size.fromHeight(48),
                                    ),
                                    onPressed: busy ? null : submitAuth,
                                    child: Text(
                                      busy
                                          ? 'Please wait…'
                                          : registering
                                          ? 'Create account'
                                          : 'Sign in',
                                    ),
                                  ),
                                  TextButton(
                                    onPressed: busy
                                        ? null
                                        : () => setState(() {
                                            registering = !registering;
                                            authPasswordVisible = false;
                                          }),
                                    child: Text(
                                      registering
                                          ? 'Back to sign in'
                                          : 'Create a ${widget.accountType.role} account',
                                    ),
                                  ),
                                  if (demoEnabled)
                                    OutlinedButton(
                                      onPressed: busy
                                          ? null
                                          : () => login('demo-session', {
                                              'account':
                                                  widget.accountType.role,
                                            }),
                                      child: Text(
                                        'Try ${widget.accountType.role} demo',
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          ),
                        ),
                        Positioned(
                          top: 135,
                          left: 0,
                          right: 0,
                          child: Center(
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                color: const Color(0xff14243a),
                                borderRadius: BorderRadius.circular(15),
                                border: Border.all(
                                  color: Colors.white,
                                  width: 2,
                                ),
                              ),
                              child: Padding(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 12,
                                  vertical: 7,
                                ),
                                child: Row(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    ClipRRect(
                                      borderRadius: BorderRadius.circular(5),
                                      child: Image.asset(
                                        'assets/laundora/logo.png',
                                        package: 'orbitals_mobile',
                                        width: 27,
                                        height: 30,
                                        fit: BoxFit.contain,
                                        excludeFromSemantics: true,
                                      ),
                                    ),
                                    const SizedBox(width: 8),
                                    Text(
                                      widget.accountType.title,
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 15,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (role.isEmpty) return signIn();
    final customer = role == 'customer';
    final hasDetail = customer
        ? tab == 0 && selectedShop != null || tab == 1 && selectedOrder != null
        : tab == 0 && selectedJob != null;
    final body = tab == 2
        ? updates()
        : customer
        ? (tab == 0
              ? (selectedShop == null ? discover() : storefront())
              : (selectedOrder == null
                    ? customerOrders()
                    : customerOrderDetail()))
        : (tab == 0
              ? (selectedJob == null ? riderJobs() : riderJobDetail())
              : earnings());
    return Scaffold(
      appBar: AppBar(
        backgroundColor: customer ? paleBlue : null,
        leading: hasDetail
            ? BackButton(
                onPressed: () => setState(() {
                  if (orderFinish) {
                    orderFinish = false;
                  } else {
                    selectedShop = selectedOrder = selectedJob = null;
                  }
                }),
              )
            : null,
        title: customer
            ? const CustomerBrand()
            : Text(widget.accountType.title),
        actions: [
          IconButton(
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout),
            onPressed: busy ? null : signOut,
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () async {
          await perform(refresh);
          if (tab == 0 && usePaginatedDiscovery) await loadLaundryPage();
        },
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 820),
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: [
                if (busy) const LinearProgressIndicator(),
                if (connectionDelayed)
                  panel('Updates delayed', [
                    Text(
                      lastSync == null
                          ? 'Refresh to get the latest status.'
                          : 'Showing the last confirmed status from ${localDate(lastSync!.toIso8601String())}.',
                    ),
                    TextButton(
                      onPressed: busy ? null : () => perform(refresh),
                      child: const Text('Retry'),
                    ),
                  ]),
                ...body,
              ],
            ),
          ),
        ),
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: tab,
        onDestinationSelected: (value) {
          setState(() {
            tab = value;
            selectedShop = selectedOrder = selectedJob = null;
            orderFinish = false;
          });
          schedulePoll(immediate: true);
        },
        destinations: [
          NavigationDestination(
            icon: Icon(customer ? Icons.storefront_outlined : Icons.pedal_bike),
            label: customer ? 'Laundries' : 'Dashboard',
          ),
          NavigationDestination(
            icon: Icon(
              customer ? Icons.receipt_long_outlined : Icons.wallet_outlined,
            ),
            label: customer ? 'Orders' : 'Earnings',
          ),
          const NavigationDestination(
            icon: Icon(Icons.notifications_outlined),
            label: 'Updates',
          ),
        ],
      ),
    );
  }
}

String localDate(String iso) {
  final time = DateTime.parse(iso).toLocal();
  return '${time.day}/${time.month}/${time.year} ${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}';
}

class Booking extends StatefulWidget {
  const Booking({
    super.key,
    required this.shop,
    required this.deliveryFee,
    required this.addresses,
    required this.credit,
    required this.submit,
    this.schedule,
    this.template,
  });
  final Json shop;
  final Json? schedule;
  final Json? template;
  final int deliveryFee;
  final List<String> addresses;
  final int credit;
  final Future<bool> Function(Json) submit;

  @override
  State<Booking> createState() => _BookingState();
}

class _BookingState extends State<Booking> {
  final checkoutForm = GlobalKey<FormState>();
  int step = 0;
  bool returnToPickup = true;
  final quantities = <String, int>{};
  final address = TextEditingController();
  final returnAddress = TextEditingController();
  final note = TextEditingController();
  DateTime pickup = DateTime.now().add(const Duration(hours: 2));
  bool credit = false;
  bool saving = false;
  LatLng? pickupPin;
  LatLng? deliveryPin;

  @override
  void initState() {
    super.initState();
    final template = widget.template;
    if (template == null) {
      if (widget.addresses.length == 1) address.text = widget.addresses.single;
      return;
    }
    final offered = rows(
      widget.shop,
      'services',
    ).map((service) => service['id']).toSet();
    for (final item in rows(template, 'estimatedItems')) {
      if (offered.contains(item['id']))
        quantities[item['id']] = item['quantity'] as int;
    }
    address.text = template['address'] ?? '';
    returnAddress.text = template['deliveryAddress'] ?? address.text;
    returnToPickup = returnAddress.text == address.text;
    final scheduled = DateTime.tryParse(widget.schedule?['nextPickup'] ?? '')
        ?.toLocal();
    if (scheduled != null &&
        scheduled.isAfter(DateTime.now()) &&
        scheduled.isBefore(DateTime.now().add(const Duration(days: 30))))
      pickup = scheduled;
  }

  Future<void> choosePin(bool pickupLocation) async {
    LatLng? selected = pickupLocation ? pickupPin : deliveryPin;
    LatLng? center = selected ?? pickupPin;
    bool locating = false;
    final result = await showModalBottomSheet<LatLng>(
      context: context,
      isScrollControlled: true,
      builder: (context) => StatefulBuilder(
        builder: (context, update) => SafeArea(
          child: FractionallySizedBox(
            heightFactor: .83,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          pickupLocation
                              ? 'Pin pickup location'
                              : 'Pin return location',
                          style: Theme.of(context).textTheme.titleLarge,
                        ),
                      ),
                      IconButton(
                        tooltip: 'Center map on my location',
                        icon: const Icon(Icons.my_location),
                        onPressed: locating
                            ? null
                            : () async {
                                update(() => locating = true);
                                try {
                                  await requestLocationPermission();
                                  final position =
                                      await Geolocator.getCurrentPosition(
                                        locationSettings:
                                            const LocationSettings(
                                              timeLimit: Duration(seconds: 10),
                                            ),
                                      );
                                  if (context.mounted)
                                    update(() {
                                      center = LatLng(
                                        position.latitude,
                                        position.longitude,
                                      );
                                      selected = center;
                                    });
                                } catch (error) {
                                  if (context.mounted) {
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      SnackBar(content: Text(error.toString())),
                                    );
                                  }
                                } finally {
                                  if (context.mounted)
                                    update(() => locating = false);
                                }
                              },
                      ),
                    ],
                  ),
                  const Text('Zoom in and tap the map to place your pin.'),
                  const SizedBox(height: 12),
                  Expanded(
                    child: HandoverMap(
                      key: ValueKey(center),
                      previewCenter: center,
                      pickup: pickupLocation ? selected : null,
                      delivery: pickupLocation ? null : selected,
                      onTap: (point) => update(() => selected = point),
                    ),
                  ),
                  const SizedBox(height: 12),
                  FilledButton(
                    onPressed: selected == null
                        ? null
                        : () => Navigator.pop(context, selected),
                    child: const Text('Use this location'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    if (!mounted || result == null) return;
    setState(() {
      if (pickupLocation) {
        pickupPin = result;
      } else {
        deliveryPin = result;
      }
    });
  }

  Map<String, double> coordinates(LatLng point) => {
    'lat': point.latitude,
    'lon': point.longitude,
  };

  @override
  void dispose() {
    address.dispose();
    returnAddress.dispose();
    note.dispose();
    super.dispose();
  }

  Future<void> choosePickup() async {
    final today = DateTime.now();
    final day = await showDatePicker(
      context: context,
      initialDate: pickup,
      firstDate: today,
      lastDate: today.add(const Duration(days: 30)),
    );
    if (!mounted || day == null) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(pickup),
    );
    if (mounted && time != null) {
      setState(
        () => pickup = DateTime(
          day.year,
          day.month,
          day.day,
          time.hour,
          time.minute,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = rows(widget.shop, 'services');
    final subtotal = services.fold<int>(
      0,
      (sum, service) =>
          sum + (service['price'] as int) * (quantities[service['id']] ?? 0),
    );
    return Scaffold(
      appBar: AppBar(
        backgroundColor: paleBlue,
        toolbarHeight: 64,
        title: CustomerBrand(
          page: [
            'Select services',
            'Pickup and return',
            'Review and book',
          ][step],
        ),
        leading: BackButton(
          onPressed: saving
              ? () {}
              : () {
                  if (step == 0) {
                    Navigator.pop(context);
                  } else {
                    setState(() => step--);
                  }
                },
        ),
      ),
      body: SafeArea(
        child: Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 680),
            child: SingleChildScrollView(
              padding: EdgeInsets.fromLTRB(
                20,
                20,
                20,
                24 + MediaQuery.viewInsetsOf(context).bottom,
              ),
              child: Form(
                key: checkoutForm,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      widget.shop['name'],
                      style: Theme.of(context).textTheme.headlineSmall,
                    ),
                    const SizedBox(height: 12),
                    LinearProgressIndicator(value: (step + 1) / 3),
                    const SizedBox(height: 16),
                    if (step == 0) ...[
                      for (final service in services)
                        ListTile(
                          contentPadding: EdgeInsets.zero,
                          title: Text(service['name']),
                          subtitle: Text(
                            '${money(service['price'])}/${service['unit']}',
                          ),
                          trailing: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              IconButton(
                                tooltip: 'Decrease quantity',
                                onPressed: (quantities[service['id']] ?? 0) == 0
                                    ? null
                                    : () => setState(
                                        () => quantities.update(
                                          service['id'],
                                          (count) => count - 1,
                                        ),
                                      ),
                                icon: const Icon(Icons.remove),
                              ),
                              Text('${quantities[service['id']] ?? 0}'),
                              IconButton(
                                tooltip: 'Increase quantity',
                                onPressed:
                                    (quantities[service['id']] ?? 0) >= 100
                                    ? null
                                    : () => setState(
                                        () => quantities.update(
                                          service['id'],
                                          (count) => count + 1,
                                          ifAbsent: () => 1,
                                        ),
                                      ),
                                icon: const Icon(Icons.add),
                              ),
                            ],
                          ),
                        ),
                    ],
                    if (step == 1) ...[
                      if (widget.addresses.isNotEmpty)
                        Wrap(
                          spacing: 8,
                          children: [
                            for (final saved in widget.addresses)
                              ActionChip(
                                label: Text(saved),
                                onPressed: () => address.text = saved,
                              ),
                          ],
                        ),
                      TextFormField(
                        controller: address,
                        maxLength: 300,
                        decoration: const InputDecoration(
                          labelText: 'Pickup address',
                          helperText: 'Include the building number and street.',
                          hintText: 'e.g. 12 Adeola Odeku Street',
                          counterText: '',
                        ),
                        validator: (value) => (value ?? '').trim().length < 5
                            ? 'Enter the street address for pickup.'
                            : null,
                      ),
                      CheckboxListTile(
                        contentPadding: EdgeInsets.zero,
                        title: const Text('Return to the pickup address'),
                        value: returnToPickup,
                        onChanged: saving
                            ? null
                            : (value) => setState(
                                () => returnToPickup = value ?? true,
                              ),
                      ),
                      if (!returnToPickup)
                        TextFormField(
                          controller: returnAddress,
                          maxLength: 300,
                          decoration: const InputDecoration(
                            labelText: 'Return address',
                            helperText:
                                'Include the building number and street.',
                            counterText: '',
                          ),
                          validator: (value) => (value ?? '').trim().length < 5
                              ? 'Enter the street address for return delivery.'
                              : null,
                        ),
                      Wrap(
                        spacing: 6,
                        children: [
                          OutlinedButton(
                            onPressed: () => choosePin(true),
                            child: Text(
                              pickupPin == null
                                  ? 'Pin pickup'
                                  : 'Edit pickup pin',
                            ),
                          ),
                          if (!returnToPickup)
                            OutlinedButton(
                              onPressed: () => choosePin(false),
                              child: Text(
                                deliveryPin == null
                                    ? 'Pin return'
                                    : 'Edit return pin',
                              ),
                            ),
                        ],
                      ),
                      TextField(
                        controller: note,
                        decoration: const InputDecoration(
                          labelText: 'Care instructions',
                        ),
                      ),
                      OutlinedButton(
                        onPressed: choosePickup,
                        child: Text(
                          'Pickup ${localDate(pickup.toIso8601String())}',
                        ),
                      ),
                    ],
                    if (step == 2) ...[
                      Text('Pickup · ${localDate(pickup.toIso8601String())}'),
                      Text('Collect from · ${address.text.trim()}'),
                      Text(
                        'Return to · ${returnToPickup ? address.text.trim() : returnAddress.text.trim()}',
                      ),
                      for (final service in services)
                        if ((quantities[service['id']] ?? 0) > 0)
                          ListTile(
                            title: Text(service['name']),
                            trailing: Text('× ${quantities[service['id']]}'),
                          ),
                      const Text('Simulated payment. No card is charged.'),
                      if (widget.credit > 0)
                        CheckboxListTile(
                          title: Text(
                            'Use available credit (${money(widget.credit)})',
                          ),
                          value: credit,
                          onChanged: (value) =>
                              setState(() => credit = value ?? false),
                        ),
                    ],
                    Text(
                      'Estimate ${money(subtotal + widget.deliveryFee)} · includes ${money(widget.deliveryFee)} delivery',
                    ),
                    const SizedBox(height: 12),
                    FilledButton(
                      onPressed: subtotal == 0 || saving
                          ? null
                          : () async {
                              if (checkoutForm.currentState?.validate() != true)
                                return;
                              if (step < 2) {
                                if (step == 1 &&
                                    !pickup.isAfter(DateTime.now())) {
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text(
                                        'Choose a future pickup time.',
                                      ),
                                    ),
                                  );
                                  return;
                                }
                                setState(() => step++);
                                return;
                              }
                              setState(() => saving = true);
                              await widget.submit({
                                'address': address.text.trim(),
                                if (!returnToPickup)
                                  'deliveryAddress': returnAddress.text.trim(),
                                if (pickupPin != null)
                                  'pickupPin': coordinates(pickupPin!),
                                if (!returnToPickup && deliveryPin != null)
                                  'deliveryPin': coordinates(deliveryPin!),
                                'note': note.text,
                                'pickupAt': pickup.toUtc().toIso8601String(),
                                'useCredit': credit,
                                'items': [
                                  for (final item in quantities.entries)
                                    if (item.value > 0)
                                      {'id': item.key, 'quantity': item.value},
                                ],
                              });
                              if (mounted) setState(() => saving = false);
                            },
                      child: Text(
                        [
                          'Continue to pickup',
                          'Review booking',
                          'Place order',
                        ][step],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

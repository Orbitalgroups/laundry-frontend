import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:url_launcher/url_launcher.dart';

import 'orbitals_theme.dart';

LatLng? locationFrom(Object? value) {
  if (value is! Map || value['lat'] is! num || value['lon'] is! num)
    return null;
  return LatLng(
    (value['lat'] as num).toDouble(),
    (value['lon'] as num).toDouble(),
  );
}

class HandoverMap extends StatelessWidget {
  const HandoverMap({
    super.key,
    this.pickup,
    this.delivery,
    this.rider,
    this.stop,
    this.stopLabel,
    this.onTap,
    this.previewCenter,
  });

  final LatLng? pickup;
  final LatLng? delivery;
  final LatLng? rider;
  final LatLng? stop;
  final String? stopLabel;
  final LatLng? previewCenter;
  final ValueChanged<LatLng>? onTap;

  static const _tileUrl = String.fromEnvironment(
    'MAP_TILE_URL',
    defaultValue: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  );

  Marker _pin(LatLng point, IconData icon, Color color, String text) => Marker(
    point: point,
    width: 52,
    height: 52,
    child: Tooltip(
      message: text,
      child: Container(
        margin: const EdgeInsets.all(4),
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: color,
          border: Border.all(color: Colors.white, width: 3),
          boxShadow: const [
            BoxShadow(
              color: Colors.black26,
              blurRadius: 10,
              offset: Offset(0, 3),
            ),
          ],
        ),
        child: Icon(
          icon,
          color: color.computeLuminance() > .45
              ? const Color(0xff172b4d)
              : Colors.white,
          size: 22,
        ),
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final locations = [
      if (pickup != null) pickup!,
      if (rider != null) rider!,
      if (delivery != null) delivery!,
      if (stop != null) stop!,
    ];
    final bounds = locations.toSet().length > 1
        ? CameraFit.bounds(
            bounds: LatLngBounds.fromPoints(locations),
            padding: const EdgeInsets.all(44),
          )
        : null;
    return ClipRRect(
      borderRadius: BorderRadius.circular(24),
      child: ColoredBox(
        color: powder,
        child: FlutterMap(
          options: MapOptions(
            initialCenter:
                locations.firstOrNull ?? previewCenter ?? const LatLng(0, 0),
            initialZoom: locations.isEmpty && previewCenter == null ? 2 : 14,
            initialCameraFit: bounds,
            maxZoom: 19,
            interactionOptions: const InteractionOptions(
              flags: InteractiveFlag.all & ~InteractiveFlag.rotate,
            ),
            onTap: onTap == null ? null : (_, point) => onTap!(point),
          ),
          children: [
            TileLayer(
              urlTemplate: _tileUrl,
              userAgentPackageName: 'com.orbitals.laundry',
            ),
            if (locations.length > 1)
              PolylineLayer(
                polylines: [
                  Polyline(
                    points: locations,
                    color: const Color(0xff315970),
                    strokeWidth: 4,
                    pattern: StrokePattern.dashed(segments: const [8, 6]),
                  ),
                ],
              ),
            MarkerLayer(
              markers: [
                if (pickup != null)
                  _pin(pickup!, Icons.shopping_bag_outlined, powder, 'Pickup'),
                if (delivery != null)
                  _pin(delivery!, Icons.check, butter, 'Delivery'),
                if (stop != null)
                  _pin(
                    stop!,
                    Icons.location_on,
                    const Color(0xff00685f),
                    stopLabel ?? 'Next stop',
                  ),
                if (rider != null)
                  _pin(
                    rider!,
                    Icons.pedal_bike,
                    const Color(0xff193557),
                    'Rider',
                  ),
              ],
            ),
            SimpleAttributionWidget(
              source: Text(
                '© OpenStreetMap contributors',
                style: Theme.of(context).textTheme.labelSmall,
              ),
              onTap: () => launchUrl(
                Uri.parse('https://www.openstreetmap.org/copyright'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class TrackingViewport extends StatefulWidget {
  const TrackingViewport({
    super.key,
    required this.stop,
    required this.stopLabel,
    required this.rider,
  });

  final LatLng? stop;
  final String stopLabel;
  final LatLng? rider;

  @override
  State<TrackingViewport> createState() => _TrackingViewportState();
}

class _TrackingViewportState extends State<TrackingViewport> {
  int cameraRevision = 0;

  @override
  Widget build(BuildContext context) => Stack(
    fit: StackFit.expand,
    children: [
      HandoverMap(
        key: ValueKey(cameraRevision),
        stop: widget.stop,
        stopLabel: widget.stopLabel,
        rider: widget.rider,
      ),
      Positioned(
        top: 12,
        right: 12,
        child: IconButton.filled(
          tooltip: 'Recenter map',
          style: IconButton.styleFrom(
            backgroundColor: Colors.white,
            foregroundColor: const Color(0xff14243a),
          ),
          icon: const Icon(Icons.my_location),
          onPressed: () => setState(() => cameraRevision++),
        ),
      ),
    ],
  );
}

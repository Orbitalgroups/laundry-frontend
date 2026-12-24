import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:orbitals_mobile/main.dart';

void main() {
  for (final account in MobileAccount.values) {
    testWidgets('${account.title} offers only its own registration',
        (tester) async {
      final client = MockClient(
        (_) async => http.Response('{"demoEnabled":true}', 200),
      );
      await tester.pumpWidget(Orbitals(accountType: account, client: client));
      await tester.pumpAndSettle();

      final other = account == MobileAccount.customer
          ? MobileAccount.rider
          : MobileAccount.customer;
      expect(find.text(account.title), findsWidgets);
      expect(find.text('Create a ${account.role} account'), findsOneWidget);
      expect(find.text('Create a ${other.role} account'), findsNothing);
      expect(find.text('Try ${account.role} demo'), findsOneWidget);
      expect(find.text('Try ${other.role} demo'), findsNothing);
    });
  }
}

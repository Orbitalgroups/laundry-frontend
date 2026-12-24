import 'package:flutter/material.dart';

const ink = Color(0xfff2f5ff);
const powder = Color(0xff243a48);
const paleBlue = Color(0xff1e2843);
const butter = Color(0xff243a48);
const paper = Color(0xff101522);

ThemeData orbitalsTheme() {
  final colors =
      ColorScheme.fromSeed(
        seedColor: const Color(0xff80c7ca),
        brightness: Brightness.dark,
        surface: paper,
      ).copyWith(
        primary: const Color(0xffe3b662),
        onPrimary: const Color(0xff211809),
        secondaryContainer: powder,
      );
  final base = ThemeData(
    colorScheme: colors,
    fontFamily: 'DM Sans',
    package: 'orbitals_mobile',
    scaffoldBackgroundColor: paper,
  );
  return base.copyWith(
    textTheme: base.textTheme
        .copyWith(
          headlineMedium: const TextStyle(
            fontFamily: 'DM Sans',
            package: 'orbitals_mobile',
            fontSize: 34,
            height: 1.05,
            letterSpacing: -1.1,
            fontWeight: FontWeight.w700,
          ),
          titleLarge: const TextStyle(
            fontFamily: 'DM Sans',
            package: 'orbitals_mobile',
            fontSize: 21,
            letterSpacing: -.45,
            fontWeight: FontWeight.w700,
          ),
        )
        .apply(bodyColor: ink, displayColor: ink),
    appBarTheme: const AppBarTheme(
      backgroundColor: paper,
      foregroundColor: ink,
      scrolledUnderElevation: 0,
    ),
    cardTheme: const CardThemeData(
      color: Color(0xff161d30),
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.all(Radius.circular(25)),
        side: BorderSide(color: Color(0xff293650)),
      ),
    ),
    inputDecorationTheme: const InputDecorationTheme(
      filled: true,
      fillColor: const Color(0xff161d30),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(24)),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(24)),
        borderSide: BorderSide(color: Color(0xff3a4865)),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(48, 48),
        shape: const StadiumBorder(),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(48, 48),
        shape: const StadiumBorder(),
      ),
    ),
    navigationBarTheme: const NavigationBarThemeData(
      backgroundColor: paleBlue,
      indicatorColor: powder,
      elevation: 0,
      height: 70,
    ),
  );
}

class WorkspaceBanner extends StatelessWidget {
  const WorkspaceBanner({
    super.key,
    required this.title,
    required this.subtitle,
    required this.icon,
  });

  final String title;
  final String subtitle;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(23),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(29),
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xff0b2d5b), Color(0xff1d4b80)],
        ),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: Theme.of(context).textTheme.headlineMedium
                      ?.copyWith(color: Colors.white),
                ),
                const SizedBox(height: 7),
                Text(
                  subtitle,
                  style: Theme.of(context).textTheme.bodyLarge
                      ?.copyWith(color: const Color(0xffe3efff)),
                ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          CircleAvatar(
            radius: 27,
            backgroundColor: Colors.white,
            foregroundColor: Color(0xff172b4d),
            child: Icon(icon),
          ),
        ],
      ),
    );
  }
}

class LaundoraPhoto extends StatelessWidget {
  const LaundoraPhoto({
    super.key,
    required this.asset,
    required this.title,
    required this.subtitle,
  });

  final String asset;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) => ClipRRect(
    borderRadius: BorderRadius.circular(24),
    child: AspectRatio(
      aspectRatio: 2.05,
      child: Stack(
        fit: StackFit.expand,
        children: [
          Image.asset(
            'assets/laundora/$asset',
            package: 'orbitals_mobile',
            fit: BoxFit.cover,
          ),
          const DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [Colors.transparent, Color(0xeb101522)],
              ),
            ),
          ),
          Align(
            alignment: Alignment.bottomLeft,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title, style: Theme.of(context).textTheme.titleLarge),
                  if (subtitle.isNotEmpty) Text(subtitle),
                ],
              ),
            ),
          ),
        ],
      ),
    ),
  );
}

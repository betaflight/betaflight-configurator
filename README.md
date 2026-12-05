![Betaflight](https://raw.githubusercontent.com/betaflight/.github/main/profile/images/bf_logo.svg#gh-light-mode-only)
![Betaflight](https://raw.githubusercontent.com/betaflight/.github/main/profile/images/bf_logo_dark.svg#gh-dark-mode-only)

# Betaflight App

[![Latest version](https://img.shields.io/github/v/release/betaflight/betaflight-app)](https://github.com/betaflight/betaflight-app/releases)
[![Build](https://img.shields.io/github/actions/workflow/status/betaflight/betaflight-app/deploy.yml?branch=master)](https://github.com/betaflight/betaflight-app/actions/workflows/deploy.yml)
[![Crowdin](https://d322cqt584bo4o.cloudfront.net/betaflight-configurator/localized.svg)](https://crowdin.com/project/betaflight-configurator)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=betaflight_betaflight-app&metric=alert_status)](https://sonarcloud.io/dashboard?id=betaflight_betaflight-app)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](https://www.gnu.org/licenses/gpl-3.0)
[![Join us on Discord!](https://img.shields.io/discord/868013470023548938)](https://discord.gg/n4E6ak4u3c)


Betaflight App is a crossplatform configuration and management application for the Betaflight flight control system.

Various types of aircraft are supported by the tool and by Betaflight, e.g. quadcopters, hexacopters, octocopters and fixed-wing aircraft.

## Installation

### PWA application

The Betaflight App is a Progressive Web Application (PWA) that can be used in a browser without installation. After opening it, you can optionally install it using your browser's install option, if available.

The most recent release of the Betaflight App is always available at [app.betaflight.com](https://app.betaflight.com)

#### Unstable Testing Versions

The latest PWA master snapshot of the App is available at [master.app.betaflight.com](https://master.app.betaflight.com/)

**Be aware that this version is intended for testing / feedback only, and may be buggy or broken, and can cause flight controller settings to be corrupted. Caution is advised when using this version.**

### Standalone

In general, we recommend the PWA version, but we also provide a standalone version for Windows, Linux, Mac and Android. It is useful if you:
- You can't access to an online environment to install the PWA App
- Need hardware access not available to the PWA on your browser or operating system, such as on Android.
- Are looking for an older or historical version

Download the installer from [Releases.](https://github.com/betaflight/betaflight-app/releases)

#### Windows users

The minimum required version of windows is Windows 8.

#### MacOS X users

Changes to the security model used in the latest versions of MacOS X 10.14 (Mojave) and 10.15 (Catalina) mean that the operating system will show an error message ('"Betaflight Configurator.app" is damaged and can’t be opened. You should move it to the Trash.') when trying to install the application. To work around this, run the following command in a terminal after installing: `sudo xattr -rd com.apple.quarantine /Applications/Betaflight\ App.app`.

#### Linux users

First step is to download the installer and keep it in your working directory, which can be done with the following command (change accordingly to the version you want):
```
wget https://github.com/betaflight/betaflight-app/releases/download/2026.12.1/betaflight-2026.12.1-amd64.deb
```

In most Linux distributions your user won't have access to serial interfaces by default. To add this access right type the following command in a terminal, log out your user and log in again:

```
sudo usermod -aG dialout ${USER}
```

Post-installation errors can be prevented by making sure the directory `/usr/share/desktop-directories` exists. To make sure it exists, run the following command before installing the package:

```
sudo mkdir /usr/share/desktop-directories/
```

The `libatomic` library must also be installed before installing Betaflight App. (If the library is missing, the installation will succeed but Betaflight App will not start.) Some Linux distributions (e.g. Fedora) will install it automatically. On Debian or Ubuntu you can install it as follows:

```
sudo apt install libatomic1
```

On Debian or Ubuntu, install the downloaded package and its dependencies with:
```
sudo apt install ./betaflight-2026.12.1-amd64.deb
```

## Languages

**Please do not submit pull requests for translation changes, but read and follow the instructions below!**

Betaflight App has been translated into several languages. The application will try to detect and use your system language if a translation into this language is available. You can help [translating the application into your language](https://github.com/betaflight/betaflight/tree/master/README.md#translators);

If you prefer to have the application in English or any other language, you can select your desired language in the first screen of the application.

## Build and Development

### Technical details

The App is a modern tool based on a PWA (Progressive Web Application) and uses primarily Node, npm, Vite, Vue and TypeScript for development and building. For Android we use Capacitor as a wrapper around the PWA. To build and develop it, follow the instructions below.

### Prepare your environment

1. Install [node.js](https://nodejs.org/) — use the exact version in [.nvmrc](./.nvmrc)
   (`nvm use` if you have [nvm](https://github.com/nvm-sh/nvm)). The bundled npm must be
   11.6.1 or newer: npm 11.6.0 and older write `package-lock.json` in a different shape, so
   an older npm makes every commit rewrite the whole lockfile. `npm install` warns with
   `EBADENGINE` if your toolchain is too old, and CI fails the *Lockfile in sync* check.

### PWA version

#### Run development version

1. Change to project folder and run `npm install`.
2. Run `npm run dev`.

The web app will be available at http://localhost:8080 with full HMR.

On the **Modes** tab, use the search field above the list to filter mode names as you
type. Search starts at two characters, matches any part of the displayed name, and
ignores case and surrounding whitespace. Results keep the existing mode order and
respect **Hide unused modes**. Clear the field or reduce it to one character to
remove the text filter; mode ranges and links are preserved while hidden.
The no-matches message appears only after mode data has loaded successfully.

#### Run production version

1. Change to project folder and run `npm install`.
2. Run `npm run build`.
3. Run `npm run preview` after build has finished.

Alternatively you can run `npm run review` to build and preview in one step.

The web app should behave directly as in production, available at http://localhost:8080.

### Desktop standalone version

The Windows, macOS and Linux versions use Tauri. Build on the operating system you want to target.

#### Prerequisites

Install [Rust with rustup](https://rustup.rs/) and the platform dependencies described in the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). The Rust toolchain is pinned in `src-tauri/rust-toolchain.toml`.

On Debian or Ubuntu, install the additional Linux dependencies used by this project:

```
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libjavascriptcoregtk-4.1-dev libsoup-3.0-dev librsvg2-dev libssl-dev libudev-dev rpm
```

#### Run development version

1. Change to the project folder and run `npm install`.
2. Run `npm run tauri:dev`.

#### Build standalone packages

1. Change to the project folder and run `npm install`.
2. Run `npm run tauri:build`.

The generated packages are in `src-tauri/target/release/bundle/`: NSIS for Windows, DMG for macOS, and DEB, RPM and AppImage for Linux. Local macOS builds are unsigned unless signing credentials are configured.

### Android version

The Android version uses Capacitor as the native wrapper with custom plugins to bridge the PWA to native capabilities.

#### Prerequisites

You need to install [Android Studio](https://developer.android.com/studio) as Capacitor apps are configured and managed through it.

#### Run development version

1. Change to project folder and run `npm install`.
2. Run `npm run android:run`.

The command will ask for the device to run the app. You need to have some Android virtual machine created or some Android phone [connected using ADB](https://developer.android.com/tools/adb).

As alternative to the step 2, you can execute a `npm run android:open` to open de project into Android Studio and run or debug the app from there.

#### Run development version with live reload

1. Change to project folder and run `npm install`.
2. Run `npm run dev -- --host`. It will start the vite server and will show you the IP address where the server is listening.
3. Run `npm run android:dev`

This will ask for the IP where the server is running (if there are more than one network interfaces). You need to have some Android virtual machine created or some Android phone [connected using ADB](https://developer.android.com/tools/adb).
Any change make in the code will reload the app in the Android device.

### Running tests

`npm test`

### Linting and type checking

`npm run lint` runs ESLint and the TypeScript checker (`vue-tsc`); CI runs the same checks. `npm run lint:fix` and `npm run format` fix what they can.

The App is written in TypeScript ([#5542](https://github.com/betaflight/betaflight-app/issues/5542)):

- New files are `.ts`, and components use `<script setup lang="ts">`. Lint rejects a `.js` file under `src/`; the only exceptions are the dev-only `src/js/msp/debug/` and the vendored `src/js/utils/three/`, each typed by a `.d.ts`.
- `strict` is on and `allowJs` is off, so everything the App imports is type-checked.
- A test you change for another reason converts to `.test.ts` in the same pull request.
- Components never import MSP at runtime. Talking to the flight controller belongs in a Pinia store action or a composable, and lint enforces this. Type-only imports (`import type`) are allowed.
- Colours come from the theme tokens in `src/css/theme.css`; lint rejects a hex colour in a component's styles.

[AGENTS.md](./AGENTS.md) has the full coding conventions and architecture rules.

## Support and Developers Channel

There's a dedicated Discord server here:

https://discord.gg/n4E6ak4u3c

We also have a Facebook Group. Join us to get a place to talk about Betaflight, ask configuration questions, or just hang out with fellow pilots.

https://www.facebook.com/groups/betaflightgroup/

Etiquette: Don't ask to ask and please wait around long enough for a reply - sometimes people are out flying, asleep or at work and can't answer immediately.

### Issue trackers

For Betaflight App issues raise them here

https://github.com/betaflight/betaflight-app/issues

For Betaflight Firmware issues raise them here

https://github.com/betaflight/betaflight/issues

## Developers

We accept clean and reasonable patches, submit them!

## Credits

For the full details of the contributions made to the Betaflight App (and its predecessors) please check out the [Github contributors page](https://github.com/betaflight/betaflight-app/graphs/contributors).

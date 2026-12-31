# LAN speed test

How fast do two of **your own devices** reach each other? Start the test on one, scan the QR code with the other, and the two browsers measure the way between them.

![Result between a Mac and a Linux PC](docs/result.png)

Other self-hosted speed tests measure the way between a device and *the server*. This one measures device to device: laptop to TV, phone to NAS desktop, office to office. The server only introduces the two browsers to each other; the test data does not pass through it, so it can run on the smallest machine you have.

- **Nothing to install on the devices.** Any current browser: Chrome, Edge, Firefox, Safari, on phones too.
- **Both directions**, delay, and how much the delay varies.
- **Works without internet.** No outside server is contacted, unless you name a STUN server yourself.
- **One small program**, no database, nothing stored, no tracking.

## Run it

With Docker, on Linux:

```sh
docker run -d --name lan-speed-test --network host --restart unless-stopped ghcr.io/filesterapp/lan-speed-test
```

Then open `http://<address of that machine>:8090` on the first device. The image runs on amd64, arm64 and arm/v7, so a Raspberry Pi is enough. [compose.yaml](compose.yaml) does the same.

Without host networking (Docker Desktop, port mapping), tell it the address other devices use:

```sh
docker run -d -p 8090:8090 ghcr.io/filesterapp/lan-speed-test -url http://192.168.1.10:8090
```

On TrueNAS, install it from the [app catalog](https://apps.truenas.com/catalog/lan-speed-test_community/): search for "LAN Speed Test".

Without Docker, download the program for your system from the [releases](https://github.com/filesterapp/lan-speed-test/releases) and start it. It prints the addresses to open.

The programs are not signed: macOS and Windows ask before they start one. Or build it yourself with Go 1.24 or newer:

```sh
go install github.com/filesterapp/lan-speed-test@latest
lan-speed-test
```

| Option | Default | |
|---|---|---|
| `-listen` | `:8090` | address to listen on |
| `-url` | found by itself | address for the QR code when the page was opened as `localhost` |
| `-proxy` | off | behind a reverse proxy: take the visitor's address from the last entry of `X-Forwarded-For` |
| `-stun` | none | STUN servers, only for tests between different networks |
| `-health` | | ask the server running on `-listen` whether it is well, then exit; for container health checks |

## How exact is it?

Up to about 300 Mbit/s the network is usually the limit. Above that, the browser itself can be what slows the test down: WebRTC encrypts everything and runs over UDP. On one gigabit cable network, a plain TCP program reached 940 Mbit/s, two browsers 350 to 520. So this test tells good Wi-Fi from bad, finds the cable that only does 100 Mbit/s and the device behind a slow repeater. For the exact speed of a fast wired link, use [iperf3](https://iperf.fr/).

About 7 seconds in each direction; the slow start of a connection does not count.

## When the devices do not find each other

- A guest Wi-Fi, "AP isolation" or a VPN keeps devices apart. That is the most common reason.
- On a Mac or an iPhone, allow the browser to use the local network.

Browsers hide a device's local address behind a random `.local` name, which many networks do not pass on. The server therefore tells each device the private address it sees, and the devices use both.

## Safety

The page has no sign-in, so keep it inside your network or put it behind your own. The server passes on short messages between browsers that know the same 6-character code; pages of other sites cannot connect to it. Two devices in a test learn each other's address in the network.

Found a security problem? Please write to info@filester.app instead of opening an issue.

## Development

```sh
go test ./...
node --test test/unit.test.mjs
npm install --no-save playwright && npx playwright install chromium firefox && node test/browser.mjs
```

No build step and no JavaScript packages: `web/` is what the browser gets.

## Who makes this

The people behind [file.tc](https://www.file.tc/), a page for sending files between your devices. The same test runs there without installing anything: [file.tc/lan-speed-test](https://www.file.tc/lan-speed-test.html).

[MIT license](LICENSE)

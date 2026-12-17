# murl

Send HTTP requests through a mobile proxy from a Linux shell. Multiple scripts
can share one connection without interrupting each other. A local server
runs requests and IP changes one at a time, in the order they arrive.

```sh
murl https://example.com
murl --json https://example.com
murl ip
```

## Architecture

```mermaid
flowchart TD
    CLI["Shell or script · murl"] -->|Unix socket| Q["Local server · FIFO queue"]
    Q -->|Default| L["curl on Linux"]
    Q -->|Optional USB via adb and SSH| A["curl on Android"]
    L --> P["HTTP or HTTPS proxy"]
    A --> P
    P --> W["Destination"]
    Q -.->|Optional rotation| R["Local rotation script"]
```

Choose one transport. In the default mode, the Linux machine must be able to
reach the proxy. In USB mode, the phone must be able to reach it. If the proxy
fails, murl returns an error and never retries over a direct connection.

## Quick start

You need Linux, Node.js 20.6 or later, and an existing HTTP or HTTPS proxy.
Install curl 7.83 or later on the machine that will send requests. There are
no npm dependencies.

```sh
git clone https://github.com/Ciscodefran/murl.git
cd murl
npm test
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/murl" "$HOME/.local/bin/murl"
test -e .env || install -m 600 .env.example .env
```

Set `PROXY_SERVER` in `.env` to your proxy's origin, such as
`http://127.0.0.1:3128`. If your proxy requires authentication, set
`PROXY_USERNAME` and `PROXY_PASSWORD` separately.

Start one server per OS user and leave it running.

```sh
npm start
```

In a second terminal, make sure `~/.local/bin` is on your PATH, then run these
checks as the same user.

```sh
murl status
murl https://example.com
```

The first command checks the local server. The second tests the proxy.
Restart the server after changing its configuration.

## Usage

| Command | Result |
| --- | --- |
| `murl URL` | Write the response body to stdout. |
| `murl --json URL` | Return HTTP status, lowercase headers with array values, and a UTF-8 body. |
| `murl -o page.html URL` | Save the response bytes in the caller's working directory. |
| `murl --timeout 15 URL` | Allow 15 seconds for the transfer, excluding time in the queue. |
| `murl ip` | Request the proxy's public address from the configured lookup service. |
| `murl queue` | Show the active job and pending job types. |
| `murl status` | Show the queue and whether it is waiting for an external lock. |
| `murl rotate` | Run the configured rotation script. |
| `murl --rotate URL` | Rotate and send one request in the same turn. A failed rotation cancels the request. |

Use `-X` for the HTTP method, repeat `-H` for headers, and pass literal data with `-d`.

```sh
murl -X POST -H 'Content-Type: application/json' -d '{"name":"demo"}' https://example.com
```

HTTP error responses such as 404 or 429 still produce output. Use `--json`
to check the status and respect the destination's rate limits. Transport and
CLI errors go to stderr and exit with code 1. The transfer timeout defaults
to 30 seconds and accepts integers from 1 to 300.

The queue holds up to 100 pending jobs in memory. Restarting the server clears
it. The curl output limit is 16 MiB including response metadata.

## Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `PROXY_SERVER` | Required proxy origin without credentials | Unset |
| `PROXY_USERNAME`, `PROXY_PASSWORD` | Proxy authentication | Unset |
| `MURL_USB` | Set to 1 to run curl on Android | 0 |
| `MURL_PHONE_USER`, `MURL_PHONE_KEY` | SSH username and absolute private key path for USB | Unset |
| `MURL_LOCAL_PORT`, `MURL_PHONE_PORT` | Local adb forwarding port and phone SSH port | 8022 each |
| `MURL_KNOWN_HOSTS` | Absolute path to the SSH host key file | `~/.local/state/murl/known_hosts` |
| `MURL_IP_URL` | HTTPS endpoint used by `murl ip` | `https://api.ipify.org` |
| `PHONE_ROTATE_SCRIPT` | Absolute path to a trusted executable | Disabled |

### Optional Android USB transport

Install adb and OpenSSH on Linux. Connect an authorized Android device
running an SSH server and curl. Configure key-based SSH access, then set
`MURL_USB=1`, `MURL_PHONE_USER`, and `MURL_PHONE_KEY`. Use absolute paths in
the environment file. Reserve the local forwarding port for this phone.

Verify the phone's SSH host fingerprint independently. Pin its host key for
`[127.0.0.1]:8022` in the configured known-hosts file before sending a request.
Substitute your local port if you changed it.

### Optional IP rotation

Supply your own device-specific script. It runs locally with the server user's
permissions and receives only HOME and PATH. On success it must exit with
code 0 within 60 seconds and print a line like this to stdout.

```text
rotated: 192.0.2.1 -> 198.51.100.2
```

The two addresses must be valid and different. The default installation
cannot change a phone's IP without this script.

## Security and testing

- Use a dedicated unprivileged account. Processes running as that user can
  send jobs to `~/.local/state/murl/control.sock`. Keep its directory at mode 0700.
- Keep `.env` at mode 0600 and out of version control. Command arguments may
  appear in process listings and shell history. JSON responses can include
  cookies, and rotation results include IP addresses.
- Prefer HTTPS destinations and a trusted connection to the proxy.
- Run `npm test` for offline tests using a local mock proxy. Tests do not need a phone.

## License

[MIT](LICENSE)

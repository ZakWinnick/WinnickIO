# winnick.io for iPhone, iPad and Mac

Writes posts for [winnick.io](https://winnick.io), which sends them on to Bluesky and Mastodon. SwiftUI, no outside code.

| Folder | What's in it |
|---|---|
| `Core` | The site's API, drafts, photo prep, sending, colors and type |
| `App` | The screens |
| `Share` | "winnick.io" in the iPhone and iPad share sheet |
| `Tests` | Sending, photos and Markdown, run against a pretend site |

- **Drafts** are saved on the device as they're typed and go to the site when closed, so they show up everywhere. Posts written offline go out when the connection returns. Every post carries its own id, so a retry never posts twice.
- **Signing in** uses the site's passkey page. Each device gets its own token, kept in the Keychain, and can be removed at winnick.io/write.
- **Glass and Day One** can only be reached through their own apps, so the app hands posts to them.

## Building

The Xcode project is generated: `brew install xcodegen`, then `xcodegen` here. GitHub builds and tests every push that changes this folder, and takes screenshots on branches.

To try it with sample content, run a debug build with `-demo posts` (or `new`, `preview`, `post`, `connect`).

## TestFlight

Uploads run from the `winnickio-app` branch of [RivianSpotter](https://github.com/ZakWinnick/RivianSpotter/tree/winnickio-app), because that repository already holds the App Store Connect key and GitHub secrets can't be copied out. It builds this folder from `main`. To start one, change `run.txt` there; its README has the two options.

The app's record in App Store Connect uses the bundle ID `io.winnick.app`.

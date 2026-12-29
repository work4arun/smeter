# SASMeter

Live polls, word clouds and quizzes for company events. Everyone in the room is a dot on the big screen. When someone answers, their dot flies into the result. The host picks how each result is drawn, and can switch while people vote: Peaks, Rings, Threads, Live lines, Gauges, Proportion blocks or Single ring.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start
```

1. Open http://localhost:3000/host, create your admin login and then an event.
2. Press **Open the big screen** and put that window on the projector. Press `F` for full screen and the right arrow key to move on.
3. Phones on the same Wi-Fi scan the QR code. If they cannot connect, allow incoming connections for Node in the macOS firewall. Some office and guest Wi-Fi networks block devices from reaching each other.

To see it alone, press **Rehearse with 150 pretend people**, then **Start**. **Restart event** removes them.

## Admin login

The host pages need a username and password. The first time you open the site, it asks you to create them. This works once, and then the page only lets you sign in.

After you deploy, open the site straight away, because whoever opens it first can create the login. To avoid that moment, set `ADMIN_USER` and `ADMIN_PASSWORD` on the server instead. Keep `DATA_DIR` on a disk that survives a redeploy: if it is wiped, your events are lost and the setup page opens again.

To change the login later, run `npm run admin`. Only a salted hash is saved, in `data/admin.json`, which Git ignores.

Phones need only the 6-digit code. The big screen's link holds a key that can move the event along, so don't share it with the audience.

## Settings

| Variable | Meaning | Default |
|---|---|---|
| `PORT` | Port to listen on | 3000 |
| `PUBLIC_URL` | The app's full address, such as `https://live.example.com` or `https://example.com/meter`. Needed when the app lives under a path like `/meter` | worked out from the request |
| `ADMIN_USER`, `ADMIN_PASSWORD` | Admin login to use instead of the setup page. Replaces a saved one | `admin`, none |
| `DATA_DIR` | Where events are saved, one JSON file each | `data/` |

Run one copy of the server only. Live events are held in its memory and saved to `DATA_DIR` every second, so a restart carries on where it stopped. A host for the internet must allow WebSockets and keep that folder.

To run it under a path of an existing site, set `PUBLIC_URL` to the full address with the path and pass everything under that path to the app, WebSockets included. No code needs changing.

## Test it

- `npm test` checks voting, scoring, the order of the show, the graphs and the login.
- `npm run crowd -- 123456 500` joins an event with 500 real connections that answer every question.

## Where things are

- `shared/room.js`: the rules of an event
- `server/index.js`: web server, live connections and saving
- `server/auth.js`: the admin login
- `public/stage.js`: how the dots move and are drawn
- `public/graphs.js`: the seven graphs, and how to add another
- `public/screen.js`: what each moment on the big screen looks like
- `public/phone.js`, `public/host.js`: the audience and host pages

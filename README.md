# SASMeter

Live polls, word clouds and quizzes for company events. Everyone in the room is a dot on the big screen. When someone answers, their dot flies into the result. The host picks how each result is drawn, and can switch while people vote: Peaks, Rings, Threads, Live lines, Gauges, Proportion blocks or Single ring.

## Run it

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start
```

1. Open http://localhost:3000/host and create an event.
2. Press **Open the big screen** and put that window on the projector. Press `F` for full screen and the right arrow key to move on.
3. Phones on the same Wi-Fi scan the QR code. If they cannot connect, allow incoming connections for Node in the macOS firewall. Some office and guest Wi-Fi networks block devices from reaching each other.

To see it alone, press **Rehearse with 150 pretend people**, then **Start**. **Restart event** removes them.

The host link holds the key that controls the event, so share it only with people who should run it. Attendees need only the 6-digit code.

## Settings

| Variable | Meaning | Default |
|---|---|---|
| `PORT` | Port to listen on | 3000 |
| `PUBLIC_URL` | Address phones should use, such as `https://live.example.com` | worked out from the request |
| `DATA_DIR` | Where events are saved, one JSON file each | `data/` |

Run one copy of the server only. Live events are held in its memory and saved to `DATA_DIR` every second, so a restart carries on where it stopped. A host for the internet must allow WebSockets and keep that folder.

## Test it

- `npm test` checks voting, scoring and the order of the show.
- `npm run crowd -- 123456 500` joins an event with 500 real connections that answer every question.

## Where things are

- `shared/room.js`: the rules of an event
- `server/index.js`: web server, live connections and saving
- `public/stage.js`: how the dots move and are drawn
- `public/graphs.js`: the seven graphs, and how to add another
- `public/screen.js`: what each moment on the big screen looks like
- `public/phone.js`, `public/host.js`: the audience and host pages

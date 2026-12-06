# Livestream cache investigation

The ATEM Mini Pro encodes video into a memory cache and sends it to YouTube over one TCP connection. The cache grows whenever that connection carries less than the encoder produces. So the question is what slows that one connection.

## Running it

Start this before the stream goes live, so there's a healthy baseline to compare against. Keep the Mac awake and on the church network.

```bash
cd ~/junk/livestream && caffeinate -i node monitor.mjs --until 12:30
```

It finds the ATEM by itself, or takes `--atem 10.0.0.169`. It only reads from the ATEM, and never sends it a command or logs the stream key. It does use one of the ATEM's client connections while running. When the cache reaches `--threshold` (default 5), it shows a Mac notification, records traceroutes and writes `logs/INCIDENT`.

```bash
cd ~/junk/livestream && node analyze.mjs
```

This compares each hop during every incident to the rest of the log, and prints a five-minute table.

## How to read an incident

| What the log shows | Most likely cause |
| --- | --- |
| Only `atem` is bad | The ATEM's cable, switch port or LAN segment |
| `router` is bad too | Could be just this Mac's Wi-Fi, so don't blame the LAN until it's confirmed from a wired connection |
| `isp` onward is bad | Upload saturated by something at church, the modem, or Spectrum's local network |
| `youtube` is bad, `cloudflare` is fine | The route to YouTube, or YouTube's edge |
| Everything is healthy | The ATEM's single connection: YouTube's ingest, its specific route, or the ATEM |

Limits of these measurements:

- Everything is measured from this Mac over Wi-Fi, so Wi-Fi hiccups show up on every hop. Idle pings already spike to 100-200 ms now and then.
- One ping per second can't see very low packet loss, and low loss can matter. TCP throughput falls as loss rises: at about 20 ms round trip, roughly 0.1% loss limits a classic TCP connection to around 20 Mbps, which is the ATEM's high setting. So "every hop healthy" doesn't clear the network completely.
- The cache value's unit isn't confirmed. It's probably a percentage, and today's first stream will show its range.
- Pings to `a.rtmp.youtube.com` may reach a different Google server than the one the ATEM is connected to.

## During an incident, by hand

These are the things the monitor can't see:

1. YouTube Studio's stream health panel: note its messages and timestamps.
2. The router's per-device traffic page: is anything else uploading heavily?
3. The modem's status or log page: any upstream errors or reconnects?

## Findings so far (2026-11-01, before the service)

- ATEM Mini Pro at 10.0.0.169, control link healthy, stream idle.
- Its stream goes to `a.rtmp.youtube.com` with bitrates of 12 Mbps (low) and 20 Mbps (high). Which one is in use will show in the log once the stream starts.
- Upload measured about 100 Mbps at 9:25 with the stream idle, from the Mac over Wi-Fi. That's a floor, because latency to the router itself rose under the test, so the Wi-Fi was probably the limit. Plain lack of upload capacity looks unlikely at that hour, though it wasn't tested while people were arriving.
- Idle round trip is about 21 ms to YouTube and 22 ms to Cloudflare, with no meaningful loss.
- The connection is Spectrum (AS20115).

## First incident (2026-11-01, 10:17-10:22, before the 10:30 service)

- The stream started at 10:17:23 encoding about 11 Mbps, and the cache rose about 1% per second, reaching 100 at 10:19:13.
- It was restarted by hand at about 10:19:30. The cache came back at 39, climbed at about the same rate, and reached 100 again at 10:20:35.
- At 10:21:12 it fell to 74 by itself, then drained. It's been steady at 3 since about 10:22 at about 11 Mbps. Nothing is known to have changed at that moment. A capped upload test from the Mac began within a second of it, which is most likely coincidence.
- The Mac's Wi-Fi was bad from 10:07 to about 10:20 (it dropped to 2.4 GHz at 10:11, with bursts of 80-97% loss). It wasn't the cause: from about 10:20 the Mac had normal latency and little loss to every hop, while the cache kept filling.
- During the 10:21 test the Mac sustained about 12 Mbps to Cloudflare with normal latency, while the ATEM's connection was still struggling.
- The cache really is a percentage, since it stops at exactly 100. A healthy stream appears to sit at about 3.
- While the cache drained at about 12.5 Mbps encoding, the ATEM must have been sending faster than that, so its link isn't permanently limited.
- The state shows one-second "idle" blips during the stream (10:17:36, 10:18:02, 10:19:26, 10:20:36, 10:21:08). What they mean is unknown. The 10:21:08 one came four seconds before the sudden drop.
- Still unknown: how the ATEM connects to the router, and what YouTube Studio's stream health showed during those minutes.

## Open questions

- **Is it a slow start?** Both fills began the moment the stream did. Log more starts. A test stream 30 minutes early, when the building is empty, would separate "every stream starts this way" from "only when the room fills up".

- **Is it worse around 10:30?** Compare the five-minute table across 10:30 and across several Sundays. One Sunday can't settle this.
- **Does it follow the bitrate?** If incidents continue, try the lower bitrate for a few weeks. Change only one thing at a time, and not until there's a baseline.

## YouTube Studio messages

- 2026-11-01, after the cache cleared at about 10:22: "The stream's current bitrate (10757.20 Kbps) is higher than the recommended bitrate". That figure matches the ATEM's encoder at about 11 Mbps, so YouTube was receiving the full stream at that point.
- The same message went on: "We recommend that you use a stream bitrate of 6800 Kbps". The ATEM's two stored settings are 12 and 20 Mbps, and it was encoding 11-13 Mbps, so neither stored setting is near that. Try about 6.8 Mbps as the next experiment.

## Rest of the 2026-11-01 service

- From 10:22:30 until the monitor stopped at 12:14, the cache never went above 3, with no state blips and no ATEM link drops. The stream averaged 11.2 Mbps, ranging from 3.1 to 16.6.
- In that time, pings from the Mac lost 2 of 6712 to the router, 2 of 6711 to the ATEM, 67 of 6711 to YouTube and 4 of 6711 to Cloudflare. YouTube's ping loss was about 1%, which is more than Cloudflare's, but it didn't affect the stream.
- `analyze.mjs` blames the router for the morning incident, because the whole window includes the Mac's bad Wi-Fi. The timeline above is the better account: the cache kept filling after the Mac recovered.
- Worth finding out: what happens at church from about 10:07 to 10:20, when the Mac's Wi-Fi was bad.
- The ATEM is on Ethernet, and Andrew doesn't think there's any wireless link between it and the router (not yet traced end to end). So the Mac's Wi-Fi trouble shouldn't have reached the ATEM directly. What they share is the router and whatever switches are in the path, so check whether the router was overloaded from 10:07 to 10:20.

## 2026-11-08

- No problems reported. The monitor started late, at 10:39, after the stream was already up, so it missed how the stream started and the 10:07-10:20 window.
- From 10:39:36 to 11:56:13, when the stream ended, the cache never went above 3 and there were no state blips or ATEM link drops. The stream averaged 10.5 Mbps, ranging from 9.3 to 14.3. Settings were still 12 and 20 Mbps.
- The Mac stayed on 5 GHz the whole time, with a weakest signal of -52 dBm.
- Ping loss over 4676 pings: router 0.02%, ATEM 0.04%, Cloudflare 0.02%, YouTube 0.45%, Google DNS 0.36%. The first responding Spectrum hop lost 3.1% while later hops lost far less, so it's probably just giving pings low priority.
- Both Sundays, pings to Google's servers were lost far more often than pings to Cloudflare over the same Spectrum connection. On 11-01, from 10:22:30, YouTube lost about 1.0% and Cloudflare about 0.06%. Google may simply give pings low priority, so this isn't proof, but it fits the theory that the trouble is on the route to YouTube rather than in the building.

## 2026-11-15

- No problems. The monitor ran from 9:49 to 12:10, so it covered the 10:07-10:20 window and the stream's start.
- The stream ran from 10:35:00 to 12:06:50. The cache sat at 3 from the first second and never went higher. There were no state blips and no reconnects. The stream averaged 11.2 Mbps, with a peak of 15.3, and the settings were still 12 and 20 Mbps. So this start did not show the climb seen on 11-01.
- The Mac stayed on 5 GHz channel 36 the whole time, with a weakest signal of -51 dBm. The 10:07-10:20 window was quiet this time, unlike 11-01.
- Ping loss during the stream, over about 5500 pings each: router 0%, ATEM 0%, Cloudflare 0.04%, Google DNS 0.36%, YouTube 0.58%, first Spectrum hop 3.5%. That's the same pattern as the last two Sundays: Google's servers lose several times more pings than Cloudflare does, even on a clean day.
- At 10:30:07, with the stream still idle, the ATEM stopped answering pings for about 10 seconds. During that time the router answered normally, and the monitor's control link to the ATEM dropped from 10:30:12 to 10:30:17. That gap means the ATEM itself, or its cable or switch port, briefly went away, not the Mac's Wi-Fi. It was most likely someone at the booth turning equipment on and off around then, and a 10-second gap fits the ATEM restarting. If it happens again when nobody is touching anything, check the ATEM's cable and switch port, since a drop like that during a stream would force a reconnect.

## 2026-11-22

- The cache filled at the start again, the same way it did on 11-01. The stream started at 10:16:31 at about 11.5 Mbps. The cache held at 3 for six seconds, then climbed about 1% per second, reaching 57 by 10:17:45, when the stream was stopped. There was a two-second "idle" blip at 10:17:08, like the ones on 11-01. The ATEM was then restarted (off the network from 10:18:33 to 10:18:40), and the next stream, from 10:19:02 to 12:02:35, was healthy.
- While the cache climbed, every hop the Mac measured was normal: no lost pings to the router, the ATEM or Cloudflare, and normal latency to all of them. `analyze.mjs` agrees: every hop was healthy. This is the cleanest evidence so far that the trouble is the ATEM's one connection to YouTube, and not the building or Spectrum in general.
- During the fill the encoder fell to about 1 Mbps, probably because the picture was a still slide before the service. The cache kept climbing at the same rate anyway, so the connection was carrying almost nothing. That looks like the connection stalling, not like it being a little too slow for the bitrate.
- **YouTube's ingest changed.** On earlier Sundays `a.rtmp.youtube.com` resolved to a single address about 22 ms away (142.250.177.76, 142.251.210.108, 142.251.41.76). Today it returned 16 addresses, all 41-46 ms away. The ATEM picks one when it connects. A longer round trip makes a single TCP connection more sensitive to loss, and a different server each time could explain why the problem comes and goes. Keep logging which addresses the name returns, and how far away they are.
- The quality was switched to "HyperDeck Low" today. The second stream averaged 10.5 Mbps (peak 14.7). Before, it averaged about 11 Mbps with peaks up to 16.6. It's not known whether the switch happened before the first stream or with the restart, so today doesn't show whether the setting helped. The restart alone also cleared things on 11-01. YouTube still recommends 6.8 Mbps.
- At 10:47:06 the cache briefly rose from 3 to 5 and recovered on its own by 10:47:19. The encoder held steady at about 11 Mbps, and every hop was normal.
- Ping loss during the healthy stream, over about 6200 pings each: router 0%, ATEM 0%, Cloudflare 0.02%, YouTube 0.24%, Google DNS 0.27%, first Spectrum hop 3.8%.
- **A flaw in the monitor:** every 30 seconds, every hop (even the router) shows 2-8 seconds of latency spikes. They line up with the monitor's Wi-Fi check (`system_profiler`), which seems to make the Mac's Wi-Fi scan. That's why the p95 figures are high everywhere. It only affects the Mac's own measurements, not the ATEM. Fix: check Wi-Fi less often, or with a lighter command.
- Fixed after the service: the monitor now reads Wi-Fi through CoreWLAN (`wifi.swift`, which it compiles at startup), and that doesn't cause a scan. In a test, the router's p95 fell from about 75 ms to 7 ms. Every 5 minutes, and whenever an incident starts, it also logs an `ingest` row: every address `a.rtmp.youtube.com` returns, with a ping to each. A test just after noon, on the church network, returned a mix of servers about 20 ms away and others about 43 ms away.

## 2026-11-29

- The worst Sunday so far. The monitor started at 10:26, after the stream was already up. There were six incidents (cache peaks 12, 5, 12, 12, 27 and 71) and two stream restarts, then it was clean from about 11:00 to 12:04.
- 10:26-10:33: three small rises to 12 and one to 5, each recovering on its own.
- 10:42:41: a steady climb to 27. The stream was stopped at 10:43:13 and restarted at 10:44:40.
- 10:46:29: the ATEM went straight from streaming to idle, with the cache at 3 and no error code. Andrew saw "Error: no data" in YouTube Studio *before* the drop. So while YouTube said it was getting nothing, the ATEM's data was still leaving and being acknowledged. That's the strongest sign yet that the gap is at YouTube's end: its ingest accepting data that never reaches the stream. Restarted at 10:46:53.
- 10:56:36, 10:57:15 and 10:58:33: three stalls in a row. Each time the cache climbed about 1% per second, and twice the backlog then went out in a burst (28 to 4 in six seconds). The third reached 71 before the stream was restarted at about 10:59:37. The ATEM showed one-second "idle" blips at 10:59:37, 10:59:45 and 11:00:03, and the cache fell fast each time, so each new connection drained it quickly.
- During every fill, the router, the ATEM, Cloudflare and Google DNS were clean. Over the whole stream, YouTube lost 1.41% of pings, against 0.02% for Cloudflare. That's the biggest gap yet, and the analyzer flagged YouTube as bad in the first incident.
- Ingest servers: 13-16 addresses per check. Most were about 20 ms away and 1-5 were about 45 ms away. The monitor can't tell which one the ATEM used.
- The ATEM, read over the network: protocol 8.1.1, video format **1080p24**, service "YouTube" sending to `a.rtmp.youtube.com` (plain RTMP, port 1935), stored bitrates 12 and 20 Mbps. The stream averaged 10.9 Mbps. Quality was still "HyperDeck Low", and that preset has no bitrate in Streaming.xml.
- The church's Streaming.xml lists YouTube as `rtmps://a.rtmps.youtube.com/live2`, so the ATEM isn't using that entry. The committed `Streaming.xml` adds a "Church 6.8 Mbps" profile under "YouTube RTMP".

### Next Sunday

1. Before the service, check the ATEM's firmware version in ATEM Software Control or ATEM Setup.
2. Load `Streaming.xml`, then choose "YouTube RTMP", "Primary" and "Church 6.8 Mbps", and enter the stream key again. The monitor should show the server as `a.rtmps.youtube.com` and about 6-7 Mbps.
3. Start the monitor before the stream does.
4. If stalls continue on RTMPS, suspect the ATEM itself: firmware, or try YouTube's SRT option. To see the ATEM's own connection, mirror its switch port to the Mac and record the stream's packets during a stall.

## 2026-11-30 (Monday test with the new settings)

- Hannah loaded `Streaming.xml` and ran a private test stream. Over the network the ATEM showed service "YouTube RTMP", server `a.rtmps.youtube.com`, stored bitrates 6.0 and 6.8 Mbps, and encoding about 5.9 Mbps at 1080p24. That confirms the "Church 6.8 Mbps" profile gives 6 Mbps at 24 fps.
- In the first hour, before the monitor was running, YouTube Studio showed "no data" for a few seconds several times, each recovering on its own. About an hour in, it said "More than one ingestion is using the primary URL". Only the ATEM streams with that key, so most likely the ATEM reconnected while YouTube still held the old connection. That suggests the ATEM reconnects by itself when its connection breaks.
- The monitor ran from 2:36 to 3:20:21, when Hannah stopped the stream (a later stream, about 8 minutes in when logging began). For those 44 minutes: no state blips, the cache at 3 throughout, and no lost pings to the router or the ATEM. The YouTube ingest the Mac resolved was about 45 ms away.
- Tentative: on RTMPS at 6 Mbps, a broken connection costs a few seconds of "no data" instead of a cache that fills until someone restarts the stream. Sunday will show whether that holds during a service.

## 2026-12-06

- First Sunday service on the new settings. The ATEM (now at 10.0.0.170, which the monitor found by itself) was already streaming to `a.rtmps.youtube.com` at 6.0/6.8 Mbps when the monitor started at 10:20. It encoded about 6.1 Mbps through the service.
- One unbroken stream from before 10:20 until it was stopped at 12:07:59. There were no state changes or reconnects, and the cache stayed at 3 the whole time. The monitor logged no incidents, and nobody reported "no data" in YouTube Studio.
- The network was clean: router p95 under 12 ms, YouTube 0.29% ping loss (Nov 29: 1.41%) and Cloudflare 0.02%. Wi-Fi was -44 to -51 dBm on 5 GHz. The ingest servers ranged from about 17 ms to 55 ms, so YouTube was not sending everything to the far servers as it did on Nov 22.
- So far RTMPS at 6 Mbps looks like the fix, or at least it hides the stalls. One clean Sunday after three bad ones is encouraging but not proof, so keep running the monitor for a few more weeks.

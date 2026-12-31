Penguin Popper - 2010 - Fend off a crowd of penguins with ninja stars that match their colors, in a remake of my college capstone.

The original was a Java applet I wrote in about a week for my senior capstone at Truman State University. Its source is in `orig/`. Browsers stopped running applets years ago, so this is a rewrite in JavaScript with the original artwork, logo, sounds, colors and physics.

## How to play

- Aim with the mouse and click to throw a star. It only hurts penguins of its own color, and any of that color huddled together pop in a chain.
- A star that hits nothing of its color brings 12 more penguins.
- Your score is how many penguins you pop, but the 12 from a miss don't count.
- Press the space bar (or click the bomb at the bottom) to throw a bomb next. Popping ten penguins within a second with stars earns another one.
- Escape pauses.
- On a phone, hold it sideways (it works even with rotation locked), tap to throw, and tap the bomb to throw a bomb next. The game goes full screen when it starts, except on iPhones, which don't allow it.

The penguins don't chase you. You actually push them away, but new ones keep squeezing in from the edges until the crowd is packed tightly enough to trample you.

## How it works

- `game.js` has the rules and physics, with no drawing or input. It always steps 50 times a second, the original's top frame rate, and drawing blends between steps, so it plays the same on any screen.
- `art.js` has the original vector art, converted from the strings in `orig/shoot.java`, and `drawGame.js` draws the ice, penguins and ninja with it.
- `screens.js` has the menus, leader boards and status bar, built from the text and buttons in `ui.js`.
- `sounds.js` plays the original sound effects.
- `scores.js` gets the leader boards from the server in `server/`, or from this browser when the server can't be reached.
- `phone.js` fills a phone's screen, and sends your score through its share menu (or copies it on a computer).
- `main.js` ties it together: which screen is showing, the clock, the mouse and the keyboard.

## Fixed since 2010

- Damage was per frame, so slow computers survived longer. Now it's per second.
- A bomb touching several penguins at once went off several times.
- The instructions promised a bomb for ten penguins, but it took eleven.
- If the logo didn't load, the menu crashed.
- The game froze while it sent your score to the server, and anyone could send a fake one. Now it's sent in the background, and the server checks it.

## Changed since 2010

- The score was how long you survived. But doing nothing at all survives 87 seconds, longer than most first tries, so now it's how many penguins you pop. The ones a miss brings don't count, because otherwise spraying stars everywhere beats careful aim.
- The game was 4:3, and now it's 16:9 to suit phones and laptops. The ice has the same area, so it's just as hard.
- Missing says so where the star gave up, so you know what it cost.
- The edges of the ice turn red once half your health is gone.
- When you're trampled, you see your personal best, how many penguins you popped, your biggest chain and your accuracy, and you can share your score.
- There's a leader board for the past seven days beside the all-time one.

## Leader boards

`server/` is a Cloudflare Worker with a D1 database. The server can't count your penguins, but it can time you: it writes down when each game starts and turns away any time longer than has really gone by. Only so many penguins show up in that time, so it turns away any score above that too. Rude names are replaced with "Ninja".

In `server/`, after `npm install`:

- `npm run dev` runs it locally with its own empty database, which the game uses when it's opened from localhost.
- `npm run migrate` and `npm run deploy` update the real one. They use the `fuelish` Wrangler login, which is Andrew's personal account, because the default login on his computer is a different one. Pushing to GitHub doesn't deploy it.

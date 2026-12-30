/* A worker that performs one test song and hands over the sound, with the answers. */
self.window = self;
self.BB = {};
let seed = 1;                        // the same "random" noise every time, so only a change in Boombox changes the results
Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
importScripts('songs.js', 'answers.js');

/* A bad tape recorder: it hisses and rumbles, louder and softer, and it distorts. */
function roughen(...sides) {
  const level = Math.hypot(...sides[0].filter((_, i) => i % 1000 === 0)) / Math.sqrt(sides[0].length / 1000) * .55 + 1e-4;
  let deep = 0, middle = 0, high = 0, swell = .5, goal = .5;
  for (let i = 0; i < sides[0].length; i++) {
    const white = Math.random() * 2 - 1;
    deep = deep * .997 + white * .099;
    middle = middle * .963 + white * .297;
    high = high * .57 + white * 1.05;
    if (i % 6000 === 0) goal = Math.random() ** 2;
    swell += (goal - swell) * .0006;
    const noise = (deep + middle + high + white * .18) * .28 * level * (.25 + 1.5 * swell);
    for (const side of sides) side[i] = Math.tanh((side[i] + noise) * 2.5) * .95;
  }
}

onmessage = ({ data: { song, rough } }) => {
  const { left, right, ...truth } = BB.answers[song][1]();
  if (rough) roughen(left, right);
  postMessage({ left, right, truth }, [left.buffer, right.buffer]);
};

// Every line the mission or the sim can say must have a recording.  node tools/test-voices.mjs
import fs from 'node:fs'; import { CLIPS } from '../js/voice-lines.js';
const src = ['sim-ground', 'sim-weapons'].map((f) => fs.readFileSync(new URL('../js/' + f + '.js', import.meta.url), 'utf8')).join('') + fs.readFileSync(new URL('../js/sim-mission.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../js/sim.js', import.meta.url), 'utf8'), miss = []; let n = 0;
const need = (t) => { n++; if (!CLIPS[t]) miss.push(t); };
for (const m of src.matchAll(/'((?:[A-Z]|angels|still)[^'\n]*[.!])'/g)) if (!m[1].startsWith('./') && m[1] !== 'It came down too steeply and burned up.') need(m[1]);
for (const m of src.matchAll(/_emit\('message', '([^']+)'\)/g)) if (!['Combat needs the jet', 'Rearmed', 'It came down too steeply and burned up.', 'Take off first', 'Time back to normal', 'You are in space', 'Go faster, then pull up to leap out'].includes(m[1])) need(m[1]); need('Weapons hold'); need('Bandit inbound');
for (const k of ['Four', 'Six']) need(k + ' unknowns off Vancouver Island, inbound, not squawking.');
for (const k of ['One', 'Two', 'Three']) need(`Good kill, Viper 1. ${k} still up.`);
for (let i = 2; i <= 5; i++) need(i + ' bandits inbound'); need('No lock'); for (const k of ['pull', 'stall', 'overg', 'missile']) need(k);
const D = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']; for (let b = 10; b <= 360; b += 10) need(`Bogeys bearing ${String(b).padStart(3, '0').split('').map((c) => D[c]).join(' ')},`);
for (const c of ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']) need(`Bogeys ${c},`); for (let i = 1; i <= 40; i++) need(`${i} ${i === 1 ? 'mile' : 'miles'},`);
console.log(miss.length ? 'MISSING ' + JSON.stringify(miss) : `ok, ${n} lines all recorded`); process.exit(miss.length ? 1 : 0);

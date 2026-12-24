// Every spoken line. key = the text the game shows (or a fragment it is joined from); say = pronunciation, when it differs.
const N = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'], T = ['', '', 'twenty', 'thirty', 'forty'];
const num = (n) => (n < 20 ? N[n] : T[n / 10 | 0] + (n % 10 ? ' ' + N[n % 10] : ''));
const VOICE = { V1: ['am_michael', 1.12], SC: ['af_heart', 1.12], TW: ['bm_george', 1.12], BR: ['am_onyx', 0.86], BB: ['af_bella', 0.95] };
export const lines = [];
const add = (who, text, say) => lines.push({ text, say: say || text, voice: VOICE[who][0], speed: VOICE[who][1], clean: who === 'BB' });
const S = (...a) => add('SC', ...a), V = (...a) => add('V1', ...a), W = (...a) => add('TW', ...a), B = (...a) => add('BR', ...a), C = (...a) => add('BB', ...a);

S('Viper 1, Sidecar. Scramble, scramble, scramble.', 'Viper One, Sidecar. Scramble! Scramble! Scramble!');
S('Four unknowns off Vancouver Island, inbound, not squawking.'); S('Six unknowns off Vancouver Island, inbound, not squawking.');
V('Viper 1, canopy down and locked. Engines good.', 'Viper One, canopy down and locked. Engines good.');
W('Viper 1, Vancouver Tower. Runway two six left, cleared for immediate takeoff.', 'Viper One, Vancouver Tower. Runway two six left, cleared for immediate takeoff.');
V('Cleared to go, two six left, Viper 1.', 'Cleared to go, two six left, Viper One.'); V('Good burners. Rotating.');
W('Viper 1 airborne. Contact Sidecar. Good hunting.', 'Viper One airborne. Contact Sidecar. Good hunting.');
for (let i = 0; i < 36; i++) S(`Bogeys bearing ${String(i * 10 || 360).padStart(3, '0').split('').map((c) => N[c]).join(' ')},`);
for (const d of ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']) S(`Bogeys ${d},`);
for (let i = 1; i <= 40; i++) S(`${i} ${i === 1 ? 'mile' : 'miles'},`, `${num(i)} ${i === 1 ? 'mile' : 'miles'},`);
S('angels eighteen. Stay in burner.'); S('still hot.');
V('Radar contact. Two big, with company.'); S('Identify only, Viper 1. Weapons hold.', 'Identify only, Viper One. Weapons hold.');
V('Visual ID, Tu-95 Bear. Two of them, Flankers on the wing.', 'Visual I D, T U ninety five Bear. Two of them, Flankers on the wing.');
V('Russian aircraft, you are in Canadian airspace. Turn west now.'); B('Negative, Canadian. We continue.');
S('Viper 1, shots fired! They are turning hot. Weapons free.', 'Viper One, shots fired! They are turning hot. Weapons free!');
V('Flankers breaking hot! Viper 1 is defending.', 'Flankers breaking hot! Viper One is defending!');
S('Viper 1, declared hostile. Weapons free, weapons free.', 'Viper One, declared hostile. Weapons free, weapons free!');
S('Keep those Bears away from the city.'); S('Bears are ten miles from downtown. Hurry.'); S('Viper 1, Bears are almost feet dry. Stop them now!', 'Viper One, Bears are almost feet dry. Stop them now!');
V('Splash one Bear.', 'Splash one Bear!'); V('Splash one Flanker!'); V('Splash! Last Flanker is down.');
for (const n of ['One', 'Two', 'Three']) S(`Good kill, Viper 1. ${n} still up.`, `Good kill, Viper One. ${n} still up.`);
S('Viper 1, Sidecar. Viper 1, respond.', 'Viper One, Sidecar. Viper One, respond.'); S('Bombers are over the city. We were too late.');
B('Bear lead, turning west. We are leaving.'); S('Bears are outbound. Outstanding work, Viper 1.', 'Bears are outbound. Outstanding work, Viper One.'); S('Scope is clean. Outstanding work, Viper 1.', 'Scope is clean. Outstanding work, Viper One.');
S('Viper 1, you are cleared home. Runway two six left.', 'Viper One, you are cleared home. Runway two six left.'); W('Welcome home, Viper 1. Beautiful landing.', 'Welcome home, Viper One. Beautiful landing.');
// dogfight
S('Bandit inbound', 'Bandit inbound!'); for (let i = 2; i <= 8; i++) S(`${i} bandits inbound`, `${num(i)} bandits inbound.`); S('Wave clear. Rearmed'); S('Viper 2 is on your wing', 'Viper Two is on your wing.');
// weapons and practice range
V('Fox two', 'Fox two!'); V('Fox three', 'Fox three!'); V('Rifle', 'Rifle!'); S('Viper 1, range is hot. Drones and barges are yours.', 'Viper One, range is hot. Drones and barges are yours.');
for (const w of ['Sidewinder', 'AMRAAM', 'Maverick', 'Rockets', 'Monster trucks']) C(w, w === 'AMRAAM' ? 'Am ram.' : w + '.'); C('Good hit', 'Good hit.');
// monster trucks
for (const t of ['Kaboom!', 'Nice shot!', 'Wow! Look at that!', 'You got one!', 'Truck away!', 'Five monster trucks!', 'Ten monster trucks! You are a super pilot!', 'Twenty monster trucks! Unbelievable!']) C(t);
// cockpit warning voice
C('Weapons hold'); C('No lock'); C('Missiles rearming'); C('Guns rearmed'); C('pull', 'Pull up! Pull up!'); C('missile', 'Missile. Missile.'); C('stall', 'Stall warning. Stall warning.'); C('overg', 'Over, jee. Over, jee.');

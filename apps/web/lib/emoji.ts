const S = (s: string) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(s)].map((x) => x.segment);
export const EMOJI: [string, string, string[]][] = ([
  ['😀', 'Smileys', '😀😃😄😁😆😅🤣😂🙂🙃😉😊😇🥰😍🤩😘😗😚😙🥲😋😛😜🤪😝🤑🤗🤭🤫🤔🤐🤨😐😑😶😏😒🙄😬🤥😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵🤯🤠🥳🥸😎🤓🧐😕😟🙁😮😯😲😳🥺😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀💩🤡👻👽🤖😺😸😹😻'],
  ['👋', 'People', '👋🤚✋🖖👌🤌🤏✌️🤞🤟🤘🤙👈👉👆👇☝️👍👎✊👊🤛🤜👏🙌👐🤲🤝🙏💪🦾👀👁️👅👄🧠🫀👶🧒👦👧🧑👨👩🧓👴👵🙅🙆💁🙋🧏🙇🤦🤷👮👷🤴👸👳🧕🤵👰🎅🦸🧚🧘🏃💃🕺👫👪'],
  ['❤️', 'Hearts and symbols', '❤️🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝💯💢💥💫💦💨🕳️💬💭💤✅❌❓❗⭐🌟✨⚡🔥🎵🎶➕➖✔️♻️🔴🟠🟡🟢🔵🟣⚫⚪🏁🚩🕉️☮️'],
  ['🐻', 'Nature', '🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🙈🙉🙊🐔🐧🐦🐤🦆🦅🦉🐺🐴🦄🐝🦋🐌🐞🐢🐍🐙🐠🐬🐳🐊🐘🦒🐪🐄🐎🐕🐈🦚🌵🎄🌲🌳🌴🌱🌿🍀🍁🌷🌹🌺🌸🌼🌻🌞🌙🌍☀️⛅🌧️⛈️❄️🌈🌊'],
  ['🍔', 'Food', '🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍒🍑🥭🍍🥥🥝🍅🥑🍆🥔🥕🌽🌶️🥒🧄🧅🍞🥐🧀🥚🍳🥞🍗🍔🍟🍕🌭🥪🌮🌯🥗🍝🍜🍲🍛🍣🍱🥟🍚🍦🍩🍪🎂🍰🧁🍫🍬🍭🍯☕🍵🧃🥤🧋🥛'],
  ['⚽', 'Activity', '⚽🏀🏈⚾🎾🏐🏉🎱🏓🏸🏏🏒🥅⛳🏹🎣🥊🥋🎽🛹⛸️🎿🏋️🤸🏊🚴🏆🥇🥈🥉🏅🎖️🎫🎪🎭🎨🎬🎤🎧🎼🎹🥁🎷🎺🎸🎻🎲♟️🎯🎳🎮🧩🪁'],
  ['🚗', 'Travel and objects', '🚗🚕🚌🚓🚑🚒🚚🚜🛵🏍️🚲🛺🚂🚆✈️🚀🛸🚁⛵🚢🏠🏢🏥🏫🏰🗼🗽🛕🕌⛪🏖️🏔️🎆🌃⌚📱💻⌨️🖨️📷🎥📞📺⏰⏳🔋🔌💡🔦💰💳💎🔧🔨🔑🔒🎁🎈🎉🎊🪔📚📖✏️📌📎✂️📅📦💊🧸👓👕👗👟👑'],
  ['🇮🇳', 'Flags', '🇮🇳🇺🇸🇬🇧🇨🇦🇦🇺🇦🇪🇸🇦🇧🇩🇳🇵🇱🇰🇧🇹🇲🇻🇵🇰🇸🇬🇲🇾🇮🇩🇹🇭🇻🇳🇵🇭🇯🇵🇰🇷🇨🇳🇩🇪🇫🇷🇮🇹🇪🇸🇵🇹🇳🇱🇧🇪🇨🇭🇦🇹🇸🇪🇳🇴🇩🇰🇫🇮🇮🇪🇵🇱🇺🇦🇬🇷🇹🇷🇪🇬🇿🇦🇳🇬🇰🇪🇧🇷🇦🇷🇲🇽🇳🇿🏳️‍🌈'],
] as [string, string, string][]).map(([i, n, s]) => [i, n, S(s)]);
const R = 'nsapp-emoji';
export const recent = (): string[] => { try { return JSON.parse(localStorage.getItem(R) ?? '[]'); } catch { return []; } };
export const used = (e: string) => localStorage.setItem(R, JSON.stringify([e, ...recent().filter((x) => x !== e)].slice(0, 27)));
export const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

// Original text stickers, drawn on this device when sent.
export const STICKERS: [string, string, string][] = [['Kem cho?', '#F2B43C', '👋'], ['Namaste', '#E8743B', '🙏'], ['Thank you', '#2E9C74', '💚'], ['Good morning', '#F6C945', '☀️'], ['Good night', '#40529C', '🌙'], ['Congrats!', '#C2497C', '🎉'], ['On my way', '#3387B8', '🛵'], ['Chai?', '#A8642C', '☕'], ['Miss you', '#D9556B', '🥺'], ['LOL', '#7B57AE', '😂'], ['Yes!', '#3E9B46', '👍'], ['Sorry', '#6A7B86', '😔']];
export async function drawSticker([text, color, emoji]: [string, string, string]) {
  const c = document.createElement('canvas'), x = c.getContext('2d')!; c.width = c.height = 384; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = '180px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif'; x.fillText(emoji, 192, 140);
  let s = 64; do { x.font = `800 ${--s}px system-ui`; } while (x.measureText(text).width > 310); const w = x.measureText(text).width + 56;
  x.beginPath(); x.roundRect(192 - w / 2, 252, w, 92, 46); x.lineWidth = 16; x.strokeStyle = '#fff'; x.stroke(); x.fillStyle = color; x.fill(); x.fillStyle = '#fff'; x.fillText(text, 192, 300);
  return new File([await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/webp', 0.9))], 'sticker.webp', { type: 'image/webp' });
}

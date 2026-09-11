/* The hand gestures a response can use.
 *
 * A reply is text, and text has no face: "that worked" and "that worked, finally" read
 * the same. A gesture is the one bit of body language the transcript gets — the assistant
 * writes `:thumbs-up:` and the renderer paints the icon inline, at the size of the words
 * around it.
 *
 * This list is the vocabulary and the guard in one. The markdown parser only turns a
 * `:name:` into an icon when the name is in here, so a colon-wrapped word the model wrote
 * for some other reason ("see :below:", a Windows path, a time) stays literal text. The
 * artwork lives in `packages/session-ui/src/assets/gestures/<name>.svg`, one file per key,
 * and `gesture.css` maps the keys to those files — `gesture.test.ts` fails if the three
 * ever drift apart.
 *
 * The label is what a screen reader announces, so it reads as the gesture, not the
 * filename.
 */
export const GESTURES = {
  "call-me": "call me",
  charity: "cupped hands",
  "charity-alt": "cupped hands offering",
  "clenched-fist": "clenched fist",
  "do-not-touch": "do not touch",
  easy: "easy",
  "finger-up": "finger pointing up",
  fingerprint: "fingerprint",
  "fingers-crossed": "fingers crossed",
  fist: "fist",
  "foam-fingers": "foam finger",
  "four-fingers": "four fingers",
  grab: "grabbing hand",
  hand: "open hand",
  "hand-down": "hand pointing down",
  "hand-drag": "dragging hand",
  "hand-left": "hand pointing left",
  "hand-right": "hand pointing right",
  "hand-side-view": "hand from the side",
  "hand-up": "raised hand",
  "hand-with-smartphone": "hand holding a phone",
  handshake: "handshake",
  "handshake-heart": "handshake with a heart",
  "hang-10": "hang ten",
  "helping-hand": "helping hand",
  helpline: "hand offering help",
  "high-five": "high five",
  like: "thumbs up in a circle",
  lizard: "lizard hand",
  "ok-hand": "OK hand",
  "one-finger": "one finger",
  "palm-up-hand": "palm up hand",
  peace: "peace sign",
  pray: "folded hands",
  promise: "pinky promise",
  punch: "fist bump",
  refusing: "refusing hand",
  reminder: "string around a finger",
  rock: "rock hand",
  scissors: "scissors hand",
  scout: "scout salute",
  "sign-language": "sign language hand",
  "sign-language-h": "sign language letter H",
  "sign-language-i": "sign language letter I",
  "so-so": "so-so hand",
  spock: "Vulcan salute",
  "stop-gesture": "stop hand",
  "take-it-easy": "take it easy",
  "three-fingers": "three fingers",
  "thumbs-down": "thumbs down",
  "thumbs-up": "thumbs up",
  "thumbs-up-down": "thumbs up and thumbs down",
  "two-fingers": "two fingers",
  "two-hands": "two open hands",
  "two-hands-alt": "two hands together",
} as const

export type GestureName = keyof typeof GESTURES

/** The names arrive from model output, so this asks the object, not its prototype. */
export function isGesture(name: string): name is GestureName {
  return Object.hasOwn(GESTURES, name)
}

export function gestureLabel(name: GestureName) {
  return GESTURES[name]
}

import { Capacitor, registerPlugin } from "@capacitor/core"
import type { Platform } from "@trapgaint-ai/app"

export function createReadAloud(): NonNullable<Platform["readAloud"]> {
  if (Capacitor.isNativePlatform()) {
    const speech = registerPlugin<{
      available(): Promise<{ available: boolean }>
      speak(options: { text: string; lang: string }): Promise<void>
      stop(): Promise<void>
    }>("ReplySpeech")
    return {
      available: async () => (await speech.available()).available,
      speak: (text, lang) => speech.speak({ text, lang }),
      stop: () => speech.stop(),
    }
  }

  const engine = window.speechSynthesis
  let cancel: (() => void) | undefined
  return {
    async available() {
      if (!engine || typeof SpeechSynthesisUtterance === "undefined") return false
      if (engine.getVoices().length) return true
      // Chrome loads its voice list asynchronously after the first request.
      return new Promise<boolean>((resolve) => {
        const loaded = () => {
          window.clearTimeout(timeout)
          engine.removeEventListener("voiceschanged", loaded)
          resolve(engine.getVoices().length > 0)
        }
        const timeout = window.setTimeout(loaded, 1000)
        engine.addEventListener("voiceschanged", loaded)
      })
    },
    async stop() {
      cancel?.()
    },
    speak(text, lang) {
      if (!engine || typeof SpeechSynthesisUtterance === "undefined")
        return Promise.reject(new Error("Speech synthesis is unavailable"))
      cancel?.()
      return new Promise<void>((resolve, reject) => {
        // Short utterances keep long replies within browser voice limits. Prefer a word boundary.
        const phrases = text.trim().matchAll(/[\s\S]{1,180}(?:\s+|$)|[\s\S]{1,180}/gu)
        let current: SpeechSynthesisUtterance
        const stop = () => {
          cancel = undefined
          current.onend = null
          current.onerror = null
          engine.cancel()
          resolve()
        }
        const next = () => {
          if (cancel !== stop) return
          const phrase = phrases.next()
          if (phrase.done) {
            cancel = undefined
            resolve()
            return
          }
          current = new SpeechSynthesisUtterance(phrase.value[0])
          current.lang = lang
          current.onend = next
          current.onerror = (event) => {
            if (cancel !== stop) return
            cancel = undefined
            if (event.error === "interrupted" || event.error === "canceled") return resolve()
            reject(new Error(event.error))
          }
          engine.speak(current)
        }
        cancel = stop
        next()
      })
    },
  }
}

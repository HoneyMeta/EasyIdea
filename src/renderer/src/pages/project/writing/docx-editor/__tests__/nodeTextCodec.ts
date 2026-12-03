// jsdom's TextDecoder/TextEncoder produce/accept another realm's Uint8Array than fflate and the engine
// expect. Import this first in jsdom tests that open real packages (fflate captures the encoder at load).
import { TextDecoder as NodeTextDecoder, TextEncoder as NodeTextEncoder } from 'node:util'

Object.assign(globalThis, { TextDecoder: NodeTextDecoder, TextEncoder: NodeTextEncoder })

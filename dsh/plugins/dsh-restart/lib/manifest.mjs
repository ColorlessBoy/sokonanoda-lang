/** Durable restart manifest: written after a drain, consumed by the next boot to know which Sessions a restart interrupted. */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Manifest schema version; a manifest with another version is ignored rather than guessed at. */
export const MANIFEST_VERSION = 1

/** Owns the two files under the state directory: the pending manifest a restart writes and the last consumed one (diagnostics only). */
export class ManifestStore {
  /** @param {string} dir - absolute state directory for dsh-restart. */
  constructor(dir) {
    this.dir = dir
    this.pendingPath = join(dir, 'pending-restart.json')
    this.lastPath = join(dir, 'last-restart.json')
  }

  /** Create the state directory owner-only; idempotent. */
  ensureDir() {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    try {
      chmodSync(this.dir, 0o700)
    } catch {
      // A filesystem without POSIX modes still works; the state is not secret.
    }
  }

  /** Read the pending manifest, or null when none exists or it is not a supported object. */
  read() {
    let text
    try {
      text = readFileSync(this.pendingPath, 'utf8')
    } catch {
      return null
    }
    try {
      const manifest = JSON.parse(text)
      if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) return null
      return manifest
    } catch {
      return null
    }
  }

  /** Atomically replace the pending manifest (owner-only, temp file then rename). */
  write(manifest) {
    this.ensureDir()
    const temp = `${this.pendingPath}.tmp-${process.pid}-${Date.now()}`
    writeFileSync(temp, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 })
    renameSync(temp, this.pendingPath)
  }

  /** Remove the pending manifest, if any. */
  clear() {
    rmSync(this.pendingPath, { force: true })
  }

  /**
   * Claim the pending manifest for exactly one boot: read it, move it aside to `last-restart.json`, and return it.
   * A moved manifest is never resumed twice, and the retained copy is diagnostics only.
   */
  consume() {
    const manifest = this.read()
    if (manifest === null) return null
    try {
      renameSync(this.pendingPath, this.lastPath)
    } catch {
      this.clear()
    }
    return manifest
  }

  /** Read the last consumed manifest, or null. */
  readLast() {
    try {
      const manifest = JSON.parse(readFileSync(this.lastPath, 'utf8'))
      return manifest !== null && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest : null
    } catch {
      return null
    }
  }
}

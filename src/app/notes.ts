/** Small things remembered between visits: what has been learnt, how much is written on the screen. */
export interface Notes {
  read<T>(name: string, otherwise: T): T
  write(name: string, value: unknown): void
}

export function openNotes(prefix = 'guraph.'): Notes {
  return {
    read(name, otherwise) {
      try {
        const text = localStorage.getItem(prefix + name)
        return text === null ? otherwise : (JSON.parse(text) as typeof otherwise)
      } catch {
        return otherwise
      }
    },
    write(name, value) {
      try {
        localStorage.setItem(prefix + name, JSON.stringify(value))
      } catch {
        // Private windows may refuse. Being told twice how to twist a jar is no reason to stop.
      }
    },
  }
}

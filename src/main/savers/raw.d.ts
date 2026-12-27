// Vite (electron-vite and vitest) inlines `?raw` imports as strings.
declare module '*.cjs?raw' {
  const text: string
  export default text
}

declare module '*.mjs?raw' {
  const text: string
  export default text
}

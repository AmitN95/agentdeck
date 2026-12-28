// Dark or light, as chosen on the console, else as the system says.
'use strict'
{
  const chosen = localStorage.getItem('theme')
  document.documentElement.dataset.theme = chosen === 'light' || chosen === 'dark' ? chosen : window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

// The section menu on narrow screens: close it after a link is chosen, on Escape, or on a click outside.
const menu = document.querySelector('.menu')
if (menu) {
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) menu.open = false })
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus() } })
  document.addEventListener('click', (e) => { if (menu.open && !menu.contains(e.target)) menu.open = false })
}

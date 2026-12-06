// The header's menus (Products, Resources, and the one on narrow screens) are <details> elements.
// Only one is open at a time; each closes after a link is chosen, on Escape, or on a click outside.
const menus = [...document.querySelectorAll('details.drop, details.menu')]
for (const menu of menus) {
  menu.addEventListener('toggle', () => {
    if (menu.open) for (const other of menus) if (other !== menu) other.open = false
  })
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) menu.open = false })
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  const open = menus.find((m) => m.open)
  if (open) { open.open = false; open.querySelector('summary').focus() }
})
document.addEventListener('click', (e) => {
  for (const menu of menus) if (menu.open && !menu.contains(e.target)) menu.open = false
})

// ----- Buscar escribiendo en las listas desplegables -----
// Toda lista desplegable (<select>) con varias opciones abre, al hacer clic o al empezar a escribir,
// una ventanita con un buscador: se escribe parte del texto (sin importar tildes ni mayúsculas) y se elige.
// Funciona con todas las listas del programa sin tocar cada pantalla. Para excluir una: data-sin-busqueda.
const MIN_OPCIONES = 7
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

let abierto = null // { sel, caja, input, lista, items, idx }

const aplica = (sel) => sel instanceof HTMLSelectElement && !sel.multiple && !sel.disabled && sel.size <= 1
  && !sel.hasAttribute('data-sin-busqueda') && !sel.closest('[data-sin-busqueda]') && sel.options.length >= MIN_OPCIONES

function cerrar(devolverFoco = true) {
  if (!abierto) return
  const { sel, caja } = abierto
  caja.remove(); abierto = null
  window.removeEventListener('scroll', reubicar, true); window.removeEventListener('resize', reubicar)
  if (devolverFoco) sel.focus({ preventScroll: true })
}

function elegir(op) {
  if (!abierto) return
  const { sel } = abierto
  cerrar()
  if (!op || op.disabled || sel.value === op.value) return
  // Así React (y cualquier otro código) se entera del cambio como si se hubiera elegido a mano
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, op.value)
  sel.dispatchEvent(new Event('input', { bubbles: true }))
  sel.dispatchEvent(new Event('change', { bubbles: true }))
}

function reubicar() {
  if (!abierto) return
  const { sel, caja } = abierto
  if (!sel.isConnected) { cerrar(false); return }
  const r = sel.getBoundingClientRect()
  const ancho = Math.max(r.width, 240)
  const abajo = window.innerHeight - r.bottom, arriba = r.top
  const alto = Math.min(360, Math.max(abajo, arriba) - 12)
  caja.style.width = ancho + 'px'
  caja.style.left = Math.max(6, Math.min(r.left, window.innerWidth - ancho - 6)) + 'px'
  caja.style.maxHeight = alto + 'px'
  if (abajo >= 220 || abajo >= arriba) { caja.style.top = r.bottom + 2 + 'px'; caja.style.bottom = '' }
  else { caja.style.top = ''; caja.style.bottom = window.innerHeight - r.top + 2 + 'px' }
}

function pintar() {
  const { sel, input, lista } = abierto
  const t = norm(input.value).trim().split(/\s+/).filter(Boolean)
  lista.innerHTML = ''
  const items = []
  let grupoActual = null
  ;[...sel.options].forEach((op) => {
    if (op.hidden) return
    const texto = op.textContent
    const g = op.parentElement?.tagName === 'OPTGROUP' ? op.parentElement.label : ''
    if (t.length && !t.every((p) => norm(texto + ' ' + g).includes(p))) return
    if (g && g !== grupoActual) {
      const h = document.createElement('div'); h.className = 'bs-grupo'; h.textContent = g; lista.appendChild(h)
    }
    grupoActual = g
    const d = document.createElement('div')
    d.className = 'bs-op' + (op.disabled ? ' bs-off' : '') + (op.value === sel.value ? ' bs-actual' : '')
    d.textContent = texto || '\u00a0'
    d.onmousedown = (e) => { e.preventDefault(); elegir(op) }
    lista.appendChild(d)
    items.push({ op, d })
  })
  if (!items.length) { const v = document.createElement('div'); v.className = 'bs-vacio'; v.textContent = 'Sin resultados'; lista.appendChild(v) }
  abierto.items = items
  let idx = items.findIndex((x) => x.op.value === sel.value && !x.op.disabled)
  if (t.length || idx < 0) idx = items.findIndex((x) => !x.op.disabled)
  marcar(idx, true)
}

function marcar(i, centrar) {
  const { items } = abierto
  items.forEach((x) => x.d.classList.remove('bs-sel'))
  abierto.idx = i
  if (i >= 0 && items[i]) { items[i].d.classList.add('bs-sel'); items[i].d.scrollIntoView({ block: centrar ? 'center' : 'nearest' }) }
}

function mover(delta) {
  const { items, idx } = abierto
  let i = idx
  for (let k = 0; k < items.length; k++) {
    i = Math.max(0, Math.min(items.length - 1, i + delta))
    if (!items[i].op.disabled) break
  }
  marcar(i, false)
}

function abrir(sel, textoInicial = '') {
  cerrar(false)
  const caja = document.createElement('div'); caja.className = 'bs-caja'
  const input = document.createElement('input'); input.className = 'bs-input'; input.placeholder = 'Escribe para buscar…'
  input.setAttribute('autocomplete', 'off'); input.value = textoInicial
  const lista = document.createElement('div'); lista.className = 'bs-lista'
  caja.append(input, lista)
  // Dentro de un modal se agrega al modal para que no lo tape ni lo cierre al hacer clic
  ;(sel.closest('dialog') || document.body).appendChild(caja)
  abierto = { sel, caja, input, lista, items: [], idx: -1 }
  reubicar(); pintar()
  input.focus({ preventScroll: true })
  input.oninput = pintar
  input.onkeydown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); mover(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mover(-1) }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); const x = abierto.items[abierto.idx]; if (x) elegir(x.op) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar() }
    else if (e.key === 'Tab') cerrar()
  }
  window.addEventListener('scroll', reubicar, true); window.addEventListener('resize', reubicar)
}

export function activarBusquedaEnListas() {
  document.addEventListener('mousedown', (e) => {
    if (abierto && !abierto.caja.contains(e.target)) { if (e.target === abierto.sel) { e.preventDefault(); cerrar(); return } cerrar(false) }
    const sel = e.target.closest?.('select')
    if (e.button !== 0 || !aplica(sel)) return
    e.preventDefault() // no abre la lista normal del navegador
    sel.focus({ preventScroll: true })
    abrir(sel)
  }, true)
  // Con la lista enfocada (por teclado), empezar a escribir o Alt+↓ / Enter / espacio abre el buscador
  document.addEventListener('keydown', (e) => {
    const sel = e.target
    if (abierto || !aplica(sel) || e.ctrlKey || e.metaKey) return
    if (e.key.length === 1 && e.key !== ' ' && !e.altKey) { e.preventDefault(); abrir(sel, e.key) }
    else if (e.key === 'Enter' || e.key === ' ' || (e.altKey && e.key === 'ArrowDown') || e.key === 'F4') { e.preventDefault(); abrir(sel) }
  }, true)
}

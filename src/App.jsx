import { useEffect, useRef, useState } from 'react'
import { iniciarEnVivo, detenerEnVivo } from './vivo.js'
import { sb } from './supabase.js'
import { Cargando } from './ui.jsx'
import Login from './pages/Login.jsx'
import Tablero from './pages/Tablero.jsx'
import NuevaOP from './pages/NuevaOP.jsx'
import OrdenDetalle from './pages/OrdenDetalle.jsx'
import Catalogos, { UsuariosPagina } from './pages/Catalogos.jsx'
import Tablet from './pages/Tablet.jsx'
import Horas from './pages/Horas.jsx'
import Indicadores from './pages/Indicadores.jsx'
import Programacion from './pages/Programacion.jsx'
import Logistica from './pages/Logistica.jsx'
import Conductor from './pages/Conductor.jsx'
import Pagos from './pages/pagos/Pagos.jsx'
import ConfigNomina from './pages/pagos/ConfigNomina.jsx'
import OrdenesTecnicas from './pages/config/OrdenesTecnicas.jsx'
import { MODULOS } from './nomina/datos.js'
import Diseno, { menuDiseno, VISTAS_DISENO } from './pages/diseno/Diseno.jsx'
import Inventario, { menuInventario, VISTAS_INVENTARIO } from './pages/inventario/Inventario.jsx'
import InventarioCotizacion, { pestanasInvCot } from './pages/config/InventarioCotizacion.jsx'
import { VE_COTIZACIONES } from './pages/cotizacion/Anteriores.jsx'
import { ListaCotizaciones, EditorCotizacion } from './pages/cotizacion/Cotizaciones.jsx'

function useRuta() {
  const [h, setH] = useState(window.location.hash || '#/')
  useEffect(() => {
    const f = () => setH(window.location.hash || '#/')
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  return h.replace(/^#/, '') || '/'
}

export const ir = (ruta) => { window.location.hash = ruta }

// Enlace de invitación o de recuperación de contraseña: Supabase deja "type=invite|recovery" en la dirección
const LLEGA_CON_ENLACE = /type=(invite|recovery|signup)/.test(window.location.hash + window.location.search)

function CrearClave({ onListo }) {
  const [a, setA] = useState(''), [b, setB] = useState(''), [error, setError] = useState(''), [enviando, setEnviando] = useState(false)
  const guardar = async (e) => {
    e.preventDefault(); setError('')
    if (a.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.')
    if (a !== b) return setError('Las dos contraseñas no coinciden.')
    setEnviando(true)
    const { error } = await sb.auth.updateUser({ password: a })
    setEnviando(false)
    if (error) setError(error.message); else { window.location.hash = '#/'; onListo() }
  }
  return (
    <div className="centro login">
      <img src="./logo-mqi.png" alt="MQI Más Que Impresos" className="login-logo" />
      <form className="tarjeta login-caja" onSubmit={guardar}>
        <h1 className="login-tit">Crea tu contraseña</h1>
        <p className="sub">Con ella vas a entrar al programa de ahora en adelante.</p>
        <label>Nueva contraseña<input type="password" value={a} onChange={(e) => setA(e.target.value)} required autoComplete="new-password" /></label>
        <label>Repítela<input type="password" value={b} onChange={(e) => setB(e.target.value)} required autoComplete="new-password" /></label>
        {error && <div className="aviso aviso-error">{error}</div>}
        <button className="btn btn-grande" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar y entrar'}</button>
      </form>
    </div>
  )
}

// Modo prueba del Administrador: ver la app como otro rol sin cambiar de usuario
const VISTAS = [
  ['admin|', 'Administrador'], ['consulta|', 'Consulta'],
  ['tablet|METAL', 'Tablet Metal'], ['tablet|MADERA', 'Tablet Madera'],
  ['tablet|ACRILICO', 'Tablet Acrílico'], ['tablet|GRAN FORMATO', 'Tablet Gran Formato'],
  ['tablet|PINTURA', 'Tablet Pintura'], ['tablet|INSTALACION', 'Tablet Instalación (registra el Administrador)'],
  ['logistica|', 'Pide vueltas (logística)'], ['conductor|', 'Conductor'],
  ['rrhh|', 'Recursos Humanos'], ['contabilidad|', 'Contabilidad'], ['litografia|', 'Litografía (jornada)'], ['almacenista|', 'Almacenista'],
]
// Módulos de Pagos por rol (la base de datos aplica lo mismo; esto solo arma el menú)
const MODULOS_ROL = {
  admin: MODULOS.map(([m]) => m), direccion: MODULOS.map(([m]) => m),
  rrhh: ['empleados', 'nomina', 'programados', 'ausentismos', 'vacaciones', 'prima', 'colillas'],
  contabilidad: ['horasextra', 'nomina', 'empleados', 'programados', 'ausentismos', 'vacaciones', 'prima', 'informes', 'causaciones', 'colillas'],
  litografia: ['jornadalito'],
}
const modulosDe = (p) => [...new Set([...(MODULOS_ROL[p.rol] || []), ...(p.modulos_pagos || [])])]
const leerVista = () => { try { return localStorage.getItem('mqi_ver_como') || 'admin|' } catch { return 'admin|' } }
const guardarVista = (v) => { try { localStorage.setItem('mqi_ver_como', v) } catch { /* sin almacenamiento */ } }

// Diseñadores y comerciales activos (Configuración → Empleados) para probar Diseño como cada uno
let vistasDiseno = []
async function cargarVistasDiseno() {
  try {
    const { data } = await sb.from('personas').select('nombre, rol_diseno').eq('activo', true).not('rol_diseno', 'is', null).order('nombre')
    vistasDiseno = (data || []).map((p) => p.rol_diseno === 'disenador'
      ? ['disenador|' + p.nombre, 'Diseñador · ' + p.nombre]
      : ['comercial|' + p.nombre, 'Comercial · ' + p.nombre])
  } catch { vistasDiseno = [] }
  return vistasDiseno
}
const todasVistas = () => [...VISTAS, ...vistasDiseno]

function SelectorVista({ valor, onCambio }) {
  return (
    <label className="ver-como">Ver como
      <select value={valor} onChange={(e) => onCambio(e.target.value)}>
        {VISTAS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        {vistasDiseno.length > 0 && <optgroup label="Diseño">{vistasDiseno.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</optgroup>}
        {!todasVistas().some(([v]) => v === valor) && <option value={valor}>{valor.replace('|', ' · ')}</option>}
      </select>
    </label>
  )
}

function AvisoPrueba({ valor, onCambio }) {
  if (valor === 'admin|') return null
  const nombre = todasVistas().find(([v]) => v === valor)?.[1] || valor.replace('|', ' · ')
  return (
    <div className="aviso-prueba">
      <span><b>Modo prueba:</b> estás viendo la app como <b>{nombre}</b>. Tus permisos reales siguen siendo de Administrador.</span>
      <button className="btn btn-sm" onClick={() => onCambio('admin|')}>Volver a Administrador</button>
    </div>
  )
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [perfil, setPerfil] = useState(null)
  const [error, setError] = useState('')
  const [vista, setVista] = useState(leerVista)
  const [crearClave, setCrearClave] = useState(LLEGA_CON_ENLACE)
  const [, setListasVista] = useState(0)
  const cambiarVista = (v) => { setVista(v); guardarVista(v) }

  useEffect(() => {
    sb.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = sb.auth.onAuthStateChange((ev, s) => { setSession(s); if (ev === 'PASSWORD_RECOVERY') setCrearClave(true) })
    return () => data.subscription.unsubscribe()
  }, [])

  useEffect(() => {
    setError('')
    if (!session) { setPerfil(null); return }
    sb.from('perfiles').select('*').eq('user_id', session.user.id).maybeSingle().then(({ data, error }) => {
      if (error) setError(error.message)
      else if (!data) setError('Tu usuario no tiene un perfil asignado. Pide al Administrador que lo configure.')
      else setPerfil(data)
    })
  }, [session])

  // Cambios en tiempo real entre dispositivos mientras hay sesión
  useEffect(() => { if (perfil) iniciarEnVivo(); else detenerEnVivo() }, [perfil])
  useEffect(() => { if (perfil?.rol === 'admin') cargarVistasDiseno().then(() => setListasVista((n) => n + 1)) }, [perfil])

  if (session === undefined) return <Cargando />
  if (!session) return <Login />
  if (crearClave) return <CrearClave onListo={() => setCrearClave(false)} />
  if (error) return (
    <div className="centro">
      <div className="tarjeta"><p>{error}</p><button className="btn" onClick={() => sb.auth.signOut({ scope: 'local' })}>Salir</button></div>
    </div>
  )
  if (!perfil) return <Cargando />

  const esAdmin = perfil.rol === 'admin'
  const [rolVista, areaVista] = vista.split('|')
  const deDiseno = ['disenador', 'planeador', 'comercial'].includes(rolVista)
  const efectivo = esAdmin && (VISTAS.some(([v]) => v === vista) || (deDiseno && areaVista))
    ? { ...perfil, rol: rolVista, area: deDiseno ? null : areaVista || null, diseno_nombre: deDiseno ? areaVista : null, persona_id: deDiseno ? null : perfil.persona_id }
    : perfil
  const prueba = esAdmin ? { valor: vista, onCambio: cambiarVista } : null

  if (efectivo.rol === 'tablet') return (
    <>
      {prueba && <div className="barra-prueba-tablet"><SelectorVista {...prueba} /><AvisoPrueba {...prueba} /></div>}
      <Tablet key={vista} perfil={efectivo} />
    </>
  )
  if (efectivo.rol === 'conductor') return (
    <>
      {prueba && <div className="barra-prueba-tablet"><SelectorVista {...prueba} /><AvisoPrueba {...prueba} /></div>}
      <Conductor key={vista} perfil={efectivo} />
    </>
  )
  return <Shell key={vista} perfil={efectivo} prueba={prueba} />
}

function Menu({ titulo, items, ruta }) {
  const [abierto, setAbierto] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!abierto) return
    const f = (e) => { if (ref.current && !ref.current.contains(e.target)) setAbierto(false) }
    document.addEventListener('pointerdown', f)
    return () => document.removeEventListener('pointerdown', f)
  }, [abierto])
  useEffect(() => { setAbierto(false) }, [ruta])
  if (!items.length) return null
  const activo = items.some(([r]) => ruta === r || (r === '/' && ruta.startsWith('/op/')) || (r !== '/' && ruta.startsWith(r + '/')))
  // Con una sola opción no se despliega: es un enlace directo (como Logística)
  if (items.length === 1) return <a href={`#${items[0][0]}`} className={'menu-titulo' + (activo ? ' activo' : '')}>{titulo}</a>
  return (
    <div ref={ref} className={'menu-sup' + (abierto ? ' abierto' : '')}
      onMouseEnter={(e) => e.nativeEvent.pointerType !== 'touch' && setAbierto(true)} onMouseLeave={() => setAbierto(false)}>
      <button className={'menu-titulo' + (activo ? ' activo' : '')} onClick={() => setAbierto((a) => !a)} aria-expanded={abierto}>
        {titulo} <span className="menu-flecha">▾</span>
      </button>
      <div className="menu-lista" role="menu">
        {items.map(([r, txt]) => (
          <a key={r} role="menuitem" href={`#${r}`} className={ruta === r || (r === '/' && ruta.startsWith('/op/')) ? 'activo' : ''} onClick={() => setAbierto(false)}>{txt}</a>
        ))}
      </div>
    </div>
  )
}

function Shell({ perfil, prueba }) {
  const ruta = useRuta()
  const gestor = ['admin', 'direccion'].includes(perfil.rol)
  const soloDiseno = ['disenador', 'planeador', 'comercial'].includes(perfil.rol)
  const soloPagos = ['rrhh', 'contabilidad', 'litografia'].includes(perfil.rol)
  const vistasDiseno = menuDiseno(perfil.rol)
  const itemsDiseno = vistasDiseno.map((v, i) => [i === 0 ? '/diseno' : '/diseno/' + v, VISTAS_DISENO[v]])
  const modulos = modulosDe(perfil)
  // Empleados (lista única de personal) vive en Configuración
  const itemsPagos = MODULOS.filter(([m]) => modulos.includes(m) && m !== 'empleados').map(([m, t]) => ['/pagos/' + m, t])
  const verEmpleados = modulos.includes('empleados')
  const almacenista = perfil.rol === 'almacenista'
  const vistasInv = menuInventario(perfil.rol)
  const NOMBRE_INV = Object.fromEntries(VISTAS_INVENTARIO)
  const itemsInv = vistasInv.map((v) => ['/inventario/' + v, NOMBRE_INV[v]])
  const itemsCot = VE_COTIZACIONES.includes(perfil.rol) ? [['/cotizaciones', 'Cotizaciones']] : []
  const itemsProd = soloPagos || soloDiseno || almacenista || perfil.rol === 'logistica' ? [] : [
    ['/', 'Tablero de planta'], ['/programacion', 'Programación'],
    ...(gestor ? [['/horas', 'Horas del personal'], ['/indicadores', 'Indicadores']] : []),
  ]
  // Logística es un módulo principal (ya no va dentro de Producción)
  const verLogistica = gestor || perfil.rol === 'logistica'
  const itemsConfig = gestor ? [['/config/empleados', 'Empleados'], ...(perfil.rol === 'admin' ? [['/config/usuarios', 'Usuarios']] : []), ['/catalogos', 'Parámetros de producción'], ['/config/ordenes-tecnicas', 'Órdenes técnicas (plantillas)'], ['/config/inventario', 'Inventario y cotización'], ['/config/nomina', 'Parámetros de nómina']] : [...(verEmpleados ? [['/config/empleados', 'Empleados']] : []), ...(pestanasInvCot(perfil.rol).length ? [['/config/inventario', 'Inventario y cotización']] : [])]

  let pagina
  const m = ruta.match(/^\/op\/([0-9a-f-]+)/)
  const mp = ruta.match(/^\/pagos\/(\w+)/)
  const md = ruta.match(/^\/diseno(?:\/(\w+))?/)
  const mdo = ruta.match(/^\/diseno\/op\/([0-9a-f-]+)/)
  const mi = ruta.match(/^\/inventario(?:\/(\w+))?/)
  const mic = ruta.match(/^\/config\/inventario(?:\/(\w+))?/)
  const mcot = ruta.match(/^\/cotizaciones(?:\/([\w-]+))?/)
  if (mcot && itemsCot.length) pagina = mcot[1] && mcot[1] !== 'anteriores' ? <EditorCotizacion key={mcot[1]} id={mcot[1]} perfil={perfil} /> : <ListaCotizaciones perfil={perfil} />
  else if (mic && pestanasInvCot(perfil.rol).length) pagina = <InventarioCotizacion key={mic[1] || ''} perfil={perfil} tab={mic[1]} />
  else if (mi && vistasInv.length) {
    const v = mi[1] && vistasInv.includes(mi[1]) ? mi[1] : vistasInv[0]
    pagina = <Inventario key={v} vista={v} perfil={perfil} />
  } else if (almacenista) pagina = <Inventario key={vistasInv[0]} vista={vistasInv[0]} perfil={perfil} />
  else if ((ruta === '/config/empleados' || ruta === '/pagos/empleados') && verEmpleados) pagina = <Pagos key="empleados" modulo="empleados" perfil={perfil} modulos={modulos} />
  else if (mdo && (gestor || ['disenador', 'planeador'].includes(perfil.rol))) pagina = <OrdenDetalle key={mdo[1]} id={mdo[1]} perfil={perfil} gestor={gestor} modoDiseno />
  else if (md && vistasDiseno.length) {
    const v = md[1] && vistasDiseno.includes(md[1]) ? md[1] : vistasDiseno[0]
    pagina = <Diseno key={v} vista={v} perfil={perfil} />
  } else if (soloDiseno) pagina = <Diseno key={vistasDiseno[0]} vista={vistasDiseno[0]} perfil={perfil} />
  else if (mp && modulos.includes(mp[1])) pagina = <Pagos key={mp[1]} modulo={mp[1]} perfil={perfil} modulos={modulos} />
  else if (soloPagos) pagina = itemsPagos.length ? <Pagos key={itemsPagos[0][0]} modulo={itemsPagos[0][0].split('/')[2]} perfil={perfil} modulos={modulos} /> : <p>Sin módulos asignados.</p>
  else if (ruta === '/config/nomina' && gestor) pagina = <ConfigNomina perfil={perfil} />
  else if (ruta === '/config/ordenes-tecnicas' && gestor) pagina = <OrdenesTecnicas />
  // Quien solo pide vueltas (compras, Litografía…) ve únicamente Logística
  else if (perfil.rol === 'logistica') pagina = <Logistica perfil={perfil} gestor={false} />
  else if (ruta === '/logistica' && gestor) pagina = <Logistica perfil={perfil} gestor />
  else if (m) pagina = <OrdenDetalle id={m[1]} perfil={perfil} gestor={gestor} />
  else if (ruta === '/nueva' && gestor) pagina = <NuevaOP rol={perfil.rol} />
  else if (ruta === '/catalogos' && gestor) pagina = <Catalogos perfil={perfil} />
  else if (ruta === '/config/usuarios' && perfil.rol === 'admin') pagina = <UsuariosPagina perfil={perfil} />
  else if (ruta === '/horas' && gestor) pagina = <Horas perfil={perfil} />
  else if (ruta === '/programacion') pagina = <Programacion perfil={perfil} gestor={gestor} />
  else if (ruta === '/indicadores' && gestor) pagina = <Indicadores perfil={perfil} />
  else pagina = <Tablero gestor={gestor} rol={perfil.rol} />

  return (
    <div className="shell">
      <header className="barra-sup">
        <div className="marca"><img src="./logo-mqi.png" alt="MQI" className="logo" /><span>{soloPagos ? 'Nómina y HE' : soloDiseno ? 'Diseño' : perfil.rol === 'logistica' ? 'Logística' : almacenista ? 'Inventario' : 'Producción'}</span></div>
        <nav>
          <Menu titulo="Producción" items={itemsProd} ruta={ruta} />
          {verLogistica && <a href="#/logistica" className={'menu-titulo' + (ruta === '/logistica' || (perfil.rol === 'logistica' && ruta === '/') ? ' activo' : '')}>Logística</a>}
          <Menu titulo="Cotizaciones" items={itemsCot} ruta={ruta} />
          <Menu titulo="Inventario" items={itemsInv} ruta={ruta} />
          <Menu titulo="Nómina y HE" items={itemsPagos} ruta={ruta} />
          <Menu titulo="Diseño" items={itemsDiseno} ruta={ruta} />
          <Menu titulo="Configuración" items={itemsConfig} ruta={ruta} />
        </nav>
        <div className="usuario">
          {prueba && <SelectorVista {...prueba} />}
          <span>{perfil.nombre || ''} · {ROLES[perfil.rol]}</span>
          <button className="btn btn-sec btn-sm" onClick={() => sb.auth.signOut({ scope: 'local' })}>Salir</button>
        </div>
      </header>
      {prueba && <AvisoPrueba {...prueba} />}
      <main className="contenido">{pagina}</main>
    </div>
  )
}

const ROLES = { admin: 'Administrador', direccion: 'Administrador', consulta: 'Consulta', tablet: 'Tablet', logistica: 'Logística', conductor: 'Conductor', rrhh: 'Recursos Humanos', contabilidad: 'Contabilidad', litografia: 'Litografía', disenador: 'Diseño', planeador: 'Diseño (planeador)', comercial: 'Comercial', almacenista: 'Almacenista' }

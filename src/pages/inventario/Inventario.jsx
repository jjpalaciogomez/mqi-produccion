// ----- Inventario · Etapa 1: terceros (clientes y proveedores con contactos y sedes), materiales, bodegas y unidades -----
// Los movimientos (entradas por factura, salidas a OP, traslados, consumo del área) llegan en la etapa 3.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Cargando, Modal, Badge } from '../../ui.jsx'
import Importar from './Importar.jsx'
import { leerTodo, sinTildes } from './util.js'
import { Existencias, ExistenciasYPrecios } from './Historial.jsx'
import { Movimientos } from './Movimientos.jsx'
import { Solicitudes } from './Solicitudes.jsx'

const pesos = (n) => (n === null || n === undefined || n === '' ? '' : '$' + Math.round(Number(n)).toLocaleString('es-CO'))
const fechaTxt = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const MAX_FILAS = 300

export const permisosInventario = (rol) => ({
  gestor: ['admin', 'direccion'].includes(rol),
  editaMateriales: ['admin', 'direccion', 'almacenista'].includes(rol),
  editaTerceros: ['admin', 'direccion', 'almacenista', 'comercial'].includes(rol),
})

export default function Inventario({ perfil, vista }) {
  const per = permisosInventario(perfil.rol)
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const cargar = useCallback(async () => {
    try {
      const [terceros, materiales, bodegas, unidades, contactos, lugares] = await Promise.all([
        leerTodo('terceros'), leerTodo('inv_materiales'),
        q(sb.from('inv_bodegas').select('*').order('orden')), q(sb.from('inv_unidades').select('*').order('nombre')),
        leerTodo('tercero_contactos', '*', 'nombre'),
        q(sb.from('lugares').select('id, tipo, nombre, direccion, municipio, contacto, telefono, activo, tercero_id').order('nombre')),
      ])
      setD({ terceros, materiales, bodegas, unidades, contactos, lugares }); setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['terceros', 'inv_materiales', 'inv_bodegas', 'inv_unidades', 'tercero_contactos', 'lugares'], 120000)

  if (!d) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  const ctx = { d, per, recargar: cargar }
  return (
    <div className="pagos">
      <Aviso>{error}</Aviso>
      {vista === 'terceros' && <Terceros {...ctx} />}
      {vista === 'materiales' && <Materiales {...ctx} />}
      {vista === 'existencias' && <Existencias {...ctx} />}
      {vista === 'movimientos' && <Movimientos {...ctx} />}
      {vista === 'solicitudes' && <Solicitudes {...ctx} />}
      {vista === 'bodegas' && <BodegasUnidades {...ctx} />}
      {vista === 'importar' && per.gestor && <Importar onListo={cargar} />}
    </div>
  )
}

export const VISTAS_INVENTARIO = [['existencias', 'Existencias'], ['solicitudes', 'Solicitudes de material'], ['movimientos', 'Movimientos'], ['materiales', 'Materiales'], ['terceros', 'Clientes y proveedores']]
export const menuInventario = (rol) => {
  const p = permisosInventario(rol)
  if (p.gestor || rol === 'almacenista') return VISTAS_INVENTARIO.map(([v]) => v)
  if (rol === 'comercial') return VISTAS_INVENTARIO.map(([v]) => v).filter((v) => v !== 'solicitudes')
  return []
}

// =================== Terceros ===================
function Terceros({ d, per, recargar }) {
  const [buscar, setBuscar] = useState('')
  const [tipo, setTipo] = useState('')
  const [inactivos, setInactivos] = useState(false)
  const [form, setForm] = useState(null)
  const nContactos = useMemo(() => d.contactos.reduce((m, c) => ((m[c.tercero_id] = (m[c.tercero_id] || 0) + 1), m), {}), [d.contactos])
  const nSedes = useMemo(() => d.lugares.reduce((m, l) => (l.tercero_id ? ((m[l.tercero_id] = (m[l.tercero_id] || 0) + 1), m) : m), {}), [d.lugares])
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  const lista = d.terceros.filter((t) => (inactivos || t.activo) && (!tipo || (tipo === 'cliente' ? t.es_cliente : t.es_proveedor))
    && palabras.every((p) => sinTildes(`${t.nombre} ${t.nombre_comercial || ''} ${t.documento || ''} ${t.email || ''} ${t.municipio || ''}`).includes(p)))
  return (
    <div>
      <div className="titulo-pagina"><h1>Clientes y proveedores</h1></div>
      <p className="tenue" style={{ marginTop: -4 }}>Base única de terceros: la usan las cotizaciones (clientes), las compras (proveedores) y Logística (sus sedes son los sitios de entrega y recogida).</p>
      <div className="filtros">
        <div className="segmentado">{[['', 'Todos'], ['cliente', 'Clientes'], ['proveedor', 'Proveedores']].map(([k, t]) => <button key={k} className={tipo === k ? 'sel' : ''} onClick={() => setTipo(k)}>{t}</button>)}</div>
        <input className="buscar" placeholder="Buscar nombre, NIT, correo…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <label className="check pequeño"><input type="checkbox" checked={inactivos} onChange={(e) => setInactivos(e.target.checked)} /> Ver inactivos</label>
        {per.editaTerceros && <button className="btn" onClick={() => setForm({ es_cliente: tipo !== 'proveedor', es_proveedor: tipo === 'proveedor', tipo_doc: 'NIT', activo: true })}>+ Agregar</button>}
      </div>
      {lista.length === 0 ? <div className="vacio">{d.terceros.length ? 'Ningún tercero coincide con la búsqueda.' : 'Aún no hay clientes ni proveedores. Agrégalos aquí o impórtalos del programa anterior.'}</div> : (
        <>
          <table className="tabla tabla-click">
            <thead><tr><th>Nombre</th><th>Documento</th><th>Tipo</th><th>Teléfono</th><th>Correo</th><th className="num">Contactos</th><th className="num">Sedes</th></tr></thead>
            <tbody>{lista.slice(0, MAX_FILAS).map((t) => (
              <tr key={t.id} onClick={() => setForm(t)} className={t.activo ? '' : 'omitida'}>
                <td><b>{t.nombre}</b>{t.nombre_comercial && <div className="tenue pequeño">{t.nombre_comercial}</div>}</td>
                <td className="pequeño">{t.documento ? `${t.tipo_doc} ${t.documento}${t.dv ? '-' + t.dv : ''}` : <span className="tenue">—</span>}</td>
                <td>{t.es_cliente && <Badge tone="info">Cliente</Badge>} {t.es_proveedor && <Badge tone="muted">Proveedor</Badge>}</td>
                <td className="pequeño">{t.telefono}</td><td className="pequeño">{t.email}</td>
                <td className="num">{nContactos[t.id] || ''}</td><td className="num">{nSedes[t.id] || ''}</td>
              </tr>
            ))}</tbody>
          </table>
          {lista.length > MAX_FILAS && <p className="tenue pequeño">Mostrando {MAX_FILAS} de {lista.length}. Escribe en el buscador para encontrar los demás.</p>}
        </>
      )}
      {form && <FormTercero inicial={form} d={d} per={per} onClose={() => setForm(null)} onGuardado={(cerrar = true) => { if (cerrar) setForm(null); recargar() }} />}
    </div>
  )
}

function FormTercero({ inicial, d, per, onClose, onGuardado }) {
  const CAMPOS = ['tipo_doc', 'documento', 'dv', 'nombre', 'nombre_comercial', 'es_cliente', 'es_proveedor', 'direccion', 'municipio', 'telefono', 'telefono_2', 'email', 'email_facturacion', 'nota', 'activo']
  const [f, setF] = useState(() => Object.fromEntries(CAMPOS.map((k) => [k, inicial[k] ?? (typeof inicial[k] === 'boolean' ? false : '')])))
  const [id, setId] = useState(inicial.id || null)
  const [error, setError] = useState(''), [ok, setOk] = useState('')
  const solo = !per.editaTerceros
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const guardar = async (e) => {
    e.preventDefault(); setError(''); setOk('')
    if (!f.es_cliente && !f.es_proveedor) return setError('Marca si es cliente, proveedor o ambos.')
    const doc = String(f.documento || '').replace(/\D/g, '')
    if (doc) {
      const otro = d.terceros.find((t) => t.documento === doc && t.id !== id)
      if (otro) return setError(`Ese documento ya está registrado: ${otro.nombre}.`)
    }
    const fila = { ...Object.fromEntries(CAMPOS.map((k) => [k, typeof f[k] === 'string' ? (f[k].trim() || null) : f[k]])), documento: doc || null, tipo_doc: f.tipo_doc || 'NIT' }
    try {
      if (id) await q(sb.from('terceros').update(fila).eq('id', id))
      else { const [n] = await q(sb.from('terceros').insert(fila).select('id')); setId(n.id) }
      setOk('Guardado.'); onGuardado(false)
    } catch (err) { setError(err.message) }
  }
  return (
    <Modal titulo={id ? f.nombre : 'Nuevo cliente o proveedor'} onClose={onClose} ancho={760}>
      <form className="form" onSubmit={guardar}>
        <fieldset disabled={solo} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="fila-form">
            <label className="check"><input type="checkbox" checked={!!f.es_cliente} onChange={set('es_cliente')} /> Cliente</label>
            <label className="check"><input type="checkbox" checked={!!f.es_proveedor} onChange={set('es_proveedor')} /> Proveedor</label>
            {id && <label className="check"><input type="checkbox" checked={!!f.activo} onChange={set('activo')} /> Activo</label>}
          </div>
          <div className="fila-form">
            <label>Tipo doc.<select value={f.tipo_doc} onChange={set('tipo_doc')}>{['NIT', 'CC', 'CE', 'Pasaporte', 'Otro'].map((t) => <option key={t}>{t}</option>)}</select></label>
            <label>Número<input value={f.documento} onChange={set('documento')} inputMode="numeric" /></label>
            {f.tipo_doc === 'NIT' && <label>DV<input value={f.dv} onChange={set('dv')} style={{ width: 50 }} maxLength={1} /></label>}
            <label className="crece">Razón social / nombre<input value={f.nombre} onChange={set('nombre')} required /></label>
          </div>
          <div className="fila-form">
            <label className="crece">Nombre comercial<input value={f.nombre_comercial} onChange={set('nombre_comercial')} /></label>
            <label>Teléfono<input value={f.telefono} onChange={set('telefono')} inputMode="tel" /></label>
            <label>Teléfono 2<input value={f.telefono_2} onChange={set('telefono_2')} inputMode="tel" /></label>
          </div>
          <div className="fila-form">
            <label className="crece">Dirección de facturación<input value={f.direccion} onChange={set('direccion')} /></label>
            <label>Municipio<input value={f.municipio} onChange={set('municipio')} /></label>
          </div>
          <div className="fila-form">
            <label className="crece">Correo<input type="email" value={f.email} onChange={set('email')} /></label>
            <label className="crece">Correo de facturación electrónica<input type="email" value={f.email_facturacion} onChange={set('email_facturacion')} /></label>
          </div>
          <label>Nota<textarea rows={2} value={f.nota} onChange={set('nota')} /></label>
        </fieldset>
        <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
        <div className="acciones">
          {!solo && <button className="btn">{id ? 'Guardar cambios' : 'Crear'}</button>}
          <button type="button" className="btn btn-sec" onClick={onClose}>Cerrar</button>
        </div>
      </form>
      {id ? <>
        <Contactos terceroId={id} d={d} solo={solo} onCambio={() => onGuardado(false)} />
        <Sedes tercero={{ id, ...f }} d={d} solo={solo} onCambio={() => onGuardado(false)} />
      </> : <p className="tenue pequeño">Después de crearlo podrás agregarle contactos y sedes.</p>}
    </Modal>
  )
}

function Contactos({ terceroId, d, solo, onCambio }) {
  const lista = d.contactos.filter((c) => c.tercero_id === terceroId)
  const [nuevo, setNuevo] = useState(null)
  const [error, setError] = useState('')
  const guardar = async (c) => {
    setError('')
    if (!String(c.nombre || '').trim()) return setError('Escribe el nombre del contacto.')
    const fila = { tercero_id: terceroId, nombre: c.nombre.trim(), cargo: c.cargo?.trim() || null, telefono: c.telefono?.trim() || null, email: c.email?.trim() || null, principal: !!c.principal }
    try {
      if (fila.principal) await q(sb.from('tercero_contactos').update({ principal: false }).eq('tercero_id', terceroId))
      if (c.id) await q(sb.from('tercero_contactos').update(fila).eq('id', c.id))
      else await q(sb.from('tercero_contactos').insert(fila))
      setNuevo(null); onCambio()
    } catch (err) { setError(err.message) }
  }
  const quitar = async (c) => {
    if (!window.confirm(`¿Quitar el contacto ${c.nombre}?`)) return
    try { await q(sb.from('tercero_contactos').delete().eq('id', c.id)); onCambio() } catch (err) { setError(err.message) }
  }
  return (
    <div className="bloque-sec">
      <h4>Contactos</h4>
      {lista.length === 0 && !nuevo && <p className="tenue pequeño">Sin contactos.</p>}
      {lista.length > 0 && (
        <table className="tabla tabla-compacta">
          <thead><tr><th>Nombre</th><th>Cargo</th><th>Teléfono</th><th>Correo</th><th></th></tr></thead>
          <tbody>{lista.map((c) => (
            <tr key={c.id}>
              <td>{c.nombre} {c.principal && <Badge tone="ok">Principal</Badge>}</td><td>{c.cargo}</td><td>{c.telefono}</td><td>{c.email}</td>
              <td className="der">{!solo && <><button className="btn-link" onClick={() => setNuevo(c)}>Editar</button> · <button className="btn-link" onClick={() => quitar(c)}>Quitar</button></>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {nuevo && (
        <div className="fila-form" style={{ alignItems: 'flex-end' }}>
          <label className="crece">Nombre<input value={nuevo.nombre || ''} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} autoFocus /></label>
          <label>Cargo<input value={nuevo.cargo || ''} onChange={(e) => setNuevo({ ...nuevo, cargo: e.target.value })} /></label>
          <label>Teléfono<input value={nuevo.telefono || ''} onChange={(e) => setNuevo({ ...nuevo, telefono: e.target.value })} /></label>
          <label>Correo<input type="email" value={nuevo.email || ''} onChange={(e) => setNuevo({ ...nuevo, email: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={!!nuevo.principal} onChange={(e) => setNuevo({ ...nuevo, principal: e.target.checked })} /> Principal</label>
          <button type="button" className="btn btn-sm" onClick={() => guardar(nuevo)}>Guardar</button>
          <button type="button" className="btn btn-sec btn-sm" onClick={() => setNuevo(null)}>Cancelar</button>
        </div>
      )}
      <Aviso>{error}</Aviso>
      {!solo && !nuevo && <button type="button" className="btn btn-sec btn-sm" onClick={() => setNuevo({ principal: lista.length === 0 })}>+ Contacto</button>}
    </div>
  )
}

// Sedes = sitios de Logística enlazados a este tercero (dirección de entrega / recogida)
function Sedes({ tercero, d, solo, onCambio }) {
  const sedes = d.lugares.filter((l) => l.tercero_id === tercero.id)
  const [buscar, setBuscar] = useState('')
  const [nueva, setNueva] = useState(null)
  const [error, setError] = useState('')
  const libres = d.lugares.filter((l) => !l.tercero_id && l.activo)
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  const sugeridos = palabras.length ? libres.filter((l) => palabras.every((p) => sinTildes(`${l.nombre} ${l.direccion || ''} ${l.municipio || ''}`).includes(p))).slice(0, 8) : []
  const enlazar = async (l, si) => {
    setError('')
    try { await q(sb.from('lugares').update({ tercero_id: si ? tercero.id : null }).eq('id', l.id)); setBuscar(''); onCambio() } catch (err) { setError(err.message) }
  }
  const crear = async () => {
    setError('')
    if (!String(nueva.nombre || '').trim()) return setError('Escribe el nombre de la sede.')
    try {
      await q(sb.from('lugares').insert({ tipo: tercero.es_cliente ? 'cliente' : 'proveedor', nombre: nueva.nombre.trim(), direccion: nueva.direccion?.trim() || null,
        municipio: nueva.municipio?.trim() || null, tercero_id: tercero.id }))
      setNueva(null); onCambio()
    } catch (err) { setError(err.message) }
  }
  return (
    <div className="bloque-sec">
      <h4>Sedes <span className="tenue pequeño">(sitios de Logística: el horario de recepción y la ubicación se completan en Logística → Clientes y proveedores)</span></h4>
      {sedes.length === 0 ? <p className="tenue pequeño">Sin sedes.</p> : (
        <table className="tabla tabla-compacta">
          <tbody>{sedes.map((l) => (
            <tr key={l.id}><td><b>{l.nombre}</b></td><td>{[l.direccion, l.municipio].filter(Boolean).join(', ')}</td><td>{l.contacto}</td>
              <td className="der">{!solo && <button className="btn-link" onClick={() => enlazar(l, false)}>Desvincular</button>}</td></tr>
          ))}</tbody>
        </table>
      )}
      {!solo && <>
        <div className="fila-form" style={{ alignItems: 'flex-end' }}>
          <label className="crece">Vincular un sitio que ya existe en Logística<input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Escribe para buscar…" /></label>
          {!nueva && <button type="button" className="btn btn-sec btn-sm" onClick={() => setNueva({ nombre: tercero.nombre_comercial || tercero.nombre, direccion: '', municipio: tercero.municipio || '' })}>+ Sede nueva</button>}
        </div>
        {sugeridos.length > 0 && <ul className="lista-simple">{sugeridos.map((l) => (
          <li key={l.id}><b>{l.nombre}</b> <span className="tenue pequeño">{[l.direccion, l.municipio].filter(Boolean).join(', ')}</span> <button type="button" className="btn-link" onClick={() => enlazar(l, true)}>Vincular</button></li>
        ))}</ul>}
        {palabras.length > 0 && !sugeridos.length && <p className="tenue pequeño">Ningún sitio libre coincide.</p>}
        {nueva && (
          <div className="fila-form" style={{ alignItems: 'flex-end' }}>
            <label className="crece">Nombre de la sede<input value={nueva.nombre} onChange={(e) => setNueva({ ...nueva, nombre: e.target.value })} /></label>
            <label className="crece">Dirección<input value={nueva.direccion} onChange={(e) => setNueva({ ...nueva, direccion: e.target.value })} /></label>
            <label>Municipio<input value={nueva.municipio} onChange={(e) => setNueva({ ...nueva, municipio: e.target.value })} /></label>
            <button type="button" className="btn btn-sm" onClick={crear}>Crear</button>
            <button type="button" className="btn btn-sec btn-sm" onClick={() => setNueva(null)}>Cancelar</button>
          </div>
        )}
      </>}
      <Aviso>{error}</Aviso>
    </div>
  )
}

// =================== Materiales ===================
function Materiales({ d, per, recargar }) {
  const [buscar, setBuscar] = useState('')
  const [cat, setCat] = useState('')
  const [bod, setBod] = useState('')
  const [inactivos, setInactivos] = useState(false)
  const [form, setForm] = useState(null)
  const terPorId = useMemo(() => Object.fromEntries(d.terceros.map((t) => [t.id, t])), [d.terceros])
  const unidades = useMemo(() => Object.fromEntries(d.unidades.map((u) => [u.codigo, u.nombre])), [d.unidades])
  const bodegas = useMemo(() => Object.fromEntries(d.bodegas.map((b) => [b.codigo, b.nombre])), [d.bodegas])
  const categorias = useMemo(() => [...new Set(d.materiales.map((m) => m.categoria).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')), [d.materiales])
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  const lista = d.materiales.filter((m) => (inactivos || m.activo) && (!cat || m.categoria === cat) && (!bod || m.bodega === bod)
    && palabras.every((p) => sinTildes(`${m.codigo} ${m.nombre} ${m.descripcion || ''}`).includes(p)))
  return (
    <div>
      <div className="titulo-pagina"><h1>Materiales</h1></div>
      <p className="tenue" style={{ marginTop: -4 }}>Precios sin IVA. El último precio se usa para cotizar; el costo promedio lo calculará el inventario con cada entrada.</p>
      <div className="filtros">
        <input className="buscar" placeholder="Buscar código o nombre…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Todas las categorías</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select>
        <select value={bod} onChange={(e) => setBod(e.target.value)}><option value="">Todas las bodegas</option>{d.bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}</select>
        <label className="check pequeño"><input type="checkbox" checked={inactivos} onChange={(e) => setInactivos(e.target.checked)} /> Ver inactivos</label>
        {per.editaMateriales && <button className="btn" onClick={() => setForm({ activo: true, iva: 19, unidad: 'UND', bodega: 'ALMACEN' })}>+ Agregar</button>}
      </div>
      {lista.length === 0 ? <div className="vacio">{d.materiales.length ? 'Ningún material coincide.' : 'Aún no hay materiales. Agrégalos aquí o impórtalos del programa anterior.'}</div> : (
        <>
          <table className="tabla tabla-click">
            <thead><tr><th>Código</th><th>Material</th><th>Unidad</th><th>Categoría</th><th>Bodega</th><th className="num">Último precio</th><th>Proveedor habitual</th></tr></thead>
            <tbody>{lista.slice(0, MAX_FILAS).map((m) => (
              <tr key={m.id} onClick={() => setForm(m)} className={m.activo ? '' : 'omitida'}>
                <td className="pequeño">{m.codigo}</td>
                <td><b>{m.nombre}</b>{m.es_servicio && <> <Badge tone="muted">Servicio</Badge></>}</td>
                <td className="pequeño">{unidades[m.unidad] || m.unidad}</td><td className="pequeño">{m.categoria}</td><td className="pequeño">{bodegas[m.bodega] || m.bodega}</td>
                <td className="num">{pesos(m.precio_ultimo)}{m.fecha_precio && <div className="tenue pequeño">{fechaTxt(m.fecha_precio)}</div>}</td>
                <td className="pequeño">{terPorId[m.proveedor_id]?.nombre}</td>
              </tr>
            ))}</tbody>
          </table>
          {lista.length > MAX_FILAS && <p className="tenue pequeño">Mostrando {MAX_FILAS} de {lista.length}. Usa el buscador o los filtros para ver los demás.</p>}
        </>
      )}
      {form && <FormMaterial inicial={form} d={d} per={per} categorias={categorias} onClose={() => setForm(null)} onGuardado={() => { setForm(null); recargar() }} />}
    </div>
  )
}

function FormMaterial({ inicial, d, per, categorias, onClose, onGuardado }) {
  const CAMPOS = ['codigo', 'nombre', 'descripcion', 'unidad', 'categoria', 'bodega', 'es_servicio', 'precio_ultimo', 'fecha_precio', 'minimo', 'maximo', 'iva', 'proveedor_id', 'activo']
  const [f, setF] = useState(() => Object.fromEntries(CAMPOS.map((k) => [k, inicial[k] ?? (k === 'es_servicio' ? false : '')])))
  const [error, setError] = useState('')
  const [buscarProv, setBuscarProv] = useState('')
  const solo = !per.editaMateriales
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const prov = d.terceros.find((t) => t.id === f.proveedor_id)
  const pal = sinTildes(buscarProv).split(/\s+/).filter(Boolean)
  const provs = pal.length ? d.terceros.filter((t) => t.es_proveedor && t.activo && pal.every((p) => sinTildes(`${t.nombre} ${t.documento || ''}`).includes(p))).slice(0, 8) : []
  const sugerirCodigo = () => {
    const pref = (f.categoria || 'MAT').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 3) || 'MAT'
    const nums = d.materiales.filter((m) => m.codigo.startsWith(pref + '-')).map((m) => parseInt(m.codigo.split('-')[1], 10) || 0)
    setF({ ...f, codigo: `${pref}-${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0')}` })
  }
  const guardar = async (e) => {
    e.preventDefault(); setError('')
    const num = (v) => (v === '' || v === null ? null : Number(v))
    const fila = { codigo: f.codigo.trim().toUpperCase(), nombre: f.nombre.trim(), descripcion: f.descripcion?.trim() || null, unidad: f.unidad, categoria: f.categoria?.trim() || null,
      bodega: f.bodega || null, es_servicio: !!f.es_servicio, precio_ultimo: num(f.precio_ultimo), fecha_precio: f.fecha_precio || null, minimo: num(f.minimo), maximo: num(f.maximo),
      iva: num(f.iva) ?? 19, proveedor_id: f.proveedor_id || null, activo: f.activo === '' ? true : !!f.activo }
    if (d.materiales.some((m) => m.codigo === fila.codigo && m.id !== inicial.id)) return setError('Ya existe un material con ese código.')
    try {
      if (inicial.id) await q(sb.from('inv_materiales').update(fila).eq('id', inicial.id))
      else await q(sb.from('inv_materiales').insert(fila))
      onGuardado()
    } catch (err) { setError(err.message) }
  }
  return (
    <Modal titulo={inicial.id ? f.nombre : 'Nuevo material'} onClose={onClose} ancho={720}>
      <form className="form" onSubmit={guardar}>
        <fieldset disabled={solo} style={{ border: 0, padding: 0, margin: 0 }}>
          <div className="fila-form">
            <label>Código<span className="con-unidad"><input value={f.codigo} onChange={set('codigo')} required style={{ width: 130 }} />{!inicial.id && <button type="button" className="btn-link" onClick={sugerirCodigo}>Sugerir</button>}</span></label>
            <label className="crece">Nombre<input value={f.nombre} onChange={set('nombre')} required /></label>
          </div>
          <label>Descripción<textarea rows={2} value={f.descripcion} onChange={set('descripcion')} /></label>
          <div className="fila-form">
            <label>Unidad<select value={f.unidad} onChange={set('unidad')}>{d.unidades.map((u) => <option key={u.codigo} value={u.codigo}>{u.nombre}</option>)}</select></label>
            <label>Categoría<input list="inv-categorias" value={f.categoria} onChange={set('categoria')} /></label>
            <datalist id="inv-categorias">{categorias.map((c) => <option key={c} value={c} />)}</datalist>
            <label>Bodega habitual<select value={f.bodega} onChange={set('bodega')}>{d.bodegas.map((b) => <option key={b.codigo} value={b.codigo}>{b.nombre}</option>)}</select></label>
          </div>
          <div className="fila-form">
            <label>Último precio (sin IVA)<input type="number" min={0} step="any" value={f.precio_ultimo} onChange={set('precio_ultimo')} /></label>
            <label>Fecha del precio<input type="date" value={f.fecha_precio} onChange={set('fecha_precio')} /></label>
            <label>IVA %<input type="number" min={0} step="any" value={f.iva} onChange={set('iva')} style={{ width: 70 }} /></label>
            <label>Stock mínimo<input type="number" min={0} step="any" value={f.minimo} onChange={set('minimo')} style={{ width: 90 }} /></label>
            <label>Stock máximo<input type="number" min={0} step="any" value={f.maximo} onChange={set('maximo')} style={{ width: 90 }} /></label>
          </div>
          {inicial.id && <p className="tenue pequeño">Costo promedio ponderado: {inicial.costo_promedio != null ? pesos(inicial.costo_promedio) : 'se calculará con las entradas al inventario'}</p>}
          <div className="fila-form" style={{ alignItems: 'flex-end' }}>
            <label className="crece">Proveedor habitual
              {prov ? <span className="con-unidad"><b>{prov.nombre}</b> {!solo && <button type="button" className="btn-link" onClick={() => setF({ ...f, proveedor_id: '' })}>Cambiar</button>}</span>
                : <input value={buscarProv} onChange={(e) => setBuscarProv(e.target.value)} placeholder="Escribe para buscar un proveedor…" />}
            </label>
          </div>
          {!prov && provs.length > 0 && <ul className="lista-simple">{provs.map((t) => <li key={t.id}><button type="button" className="btn-link" onClick={() => { setF({ ...f, proveedor_id: t.id }); setBuscarProv('') }}>{t.nombre}</button> <span className="tenue pequeño">{t.documento}</span></li>)}</ul>}
          <div className="fila-form">
            <label className="check"><input type="checkbox" checked={!!f.es_servicio} onChange={set('es_servicio')} /> Es un servicio (no se guarda en bodega)</label>
            {inicial.id && <label className="check"><input type="checkbox" checked={!!f.activo} onChange={set('activo')} /> Activo</label>}
          </div>
        </fieldset>
        <Aviso>{error}</Aviso>
        <div className="acciones">
          {!solo && <button className="btn">{inicial.id ? 'Guardar cambios' : 'Crear'}</button>}
          <button type="button" className="btn btn-sec" onClick={onClose}>Cerrar</button>
        </div>
      </form>
      {inicial.id && <ExistenciasYPrecios material={inicial} d={d} />}
    </Modal>
  )
}

// =================== Bodegas y unidades ===================
function BodegasUnidades({ d, per, recargar }) {
  const [error, setError] = useState('')
  const [nb, setNb] = useState({ codigo: '', nombre: '' })
  const [nu, setNu] = useState({ codigo: '', nombre: '' })
  const usoB = d.materiales.reduce((m, x) => ((m[x.bodega] = (m[x.bodega] || 0) + 1), m), {})
  const usoU = d.materiales.reduce((m, x) => ((m[x.unidad] = (m[x.unidad] || 0) + 1), m), {})
  const run = async (fn) => { setError(''); try { await fn(); recargar() } catch (e) { setError(e.message) } }
  return (
    <div>
      <Aviso>{error}</Aviso>
      <div className="dos-col">
        <div>
          <h3>Bodegas</h3>
          <table className="tabla tabla-compacta">
            <thead><tr><th>Código</th><th>Nombre</th><th className="num">Materiales</th><th></th></tr></thead>
            <tbody>{d.bodegas.map((b) => (
              <tr key={b.codigo} className={b.activo ? '' : 'omitida'}><td className="pequeño">{b.codigo}</td>
                <td>{per.gestor ? <input defaultValue={b.nombre} onBlur={(e) => e.target.value.trim() && e.target.value !== b.nombre && run(() => q(sb.from('inv_bodegas').update({ nombre: e.target.value.trim() }).eq('codigo', b.codigo)))} /> : b.nombre}</td>
                <td className="num">{usoB[b.codigo] || ''}</td>
                <td>{per.gestor && <button className="btn-link" onClick={() => run(() => q(sb.from('inv_bodegas').update({ activo: !b.activo }).eq('codigo', b.codigo)))}>{b.activo ? 'Desactivar' : 'Activar'}</button>}</td></tr>
            ))}</tbody>
          </table>
          {per.gestor && <div className="form" style={{ marginTop: 10 }}><div className="fila-form" style={{ alignItems: 'flex-end' }}>
            <label>Código<input value={nb.codigo} onChange={(e) => setNb({ ...nb, codigo: e.target.value.toUpperCase() })} style={{ width: 120 }} /></label>
            <label className="crece">Nombre<input value={nb.nombre} onChange={(e) => setNb({ ...nb, nombre: e.target.value })} /></label>
            <button className="btn btn-sm" disabled={!nb.codigo.trim() || !nb.nombre.trim()} onClick={() => run(async () => { await q(sb.from('inv_bodegas').insert({ codigo: nb.codigo.trim(), nombre: nb.nombre.trim(), orden: d.bodegas.length })); setNb({ codigo: '', nombre: '' }) })}>Agregar</button>
          </div></div>}
        </div>
        <div>
          <h3>Unidades de medida</h3>
          <p className="tenue pequeño">Se compra y se consume en la misma unidad.</p>
          <table className="tabla tabla-compacta">
            <thead><tr><th>Código</th><th>Nombre</th><th className="num">Materiales</th></tr></thead>
            <tbody>{d.unidades.map((u) => (
              <tr key={u.codigo}><td className="pequeño">{u.codigo}</td>
                <td>{per.editaMateriales ? <input defaultValue={u.nombre} onBlur={(e) => e.target.value.trim() && e.target.value !== u.nombre && run(() => q(sb.from('inv_unidades').update({ nombre: e.target.value.trim() }).eq('codigo', u.codigo)))} /> : u.nombre}</td>
                <td className="num">{usoU[u.codigo] || ''}</td></tr>
            ))}</tbody>
          </table>
          {per.editaMateriales && <div className="form" style={{ marginTop: 10 }}><div className="fila-form" style={{ alignItems: 'flex-end' }}>
            <label>Código<input value={nu.codigo} onChange={(e) => setNu({ ...nu, codigo: e.target.value.toUpperCase() })} style={{ width: 90 }} /></label>
            <label className="crece">Nombre<input value={nu.nombre} onChange={(e) => setNu({ ...nu, nombre: e.target.value })} /></label>
            <button className="btn btn-sm" disabled={!nu.codigo.trim() || !nu.nombre.trim()} onClick={() => run(async () => { await q(sb.from('inv_unidades').insert({ codigo: nu.codigo.trim(), nombre: nu.nombre.trim() })); setNu({ codigo: '', nombre: '' }) })}>Agregar</button>
          </div></div>}
        </div>
      </div>
    </div>
  )
}

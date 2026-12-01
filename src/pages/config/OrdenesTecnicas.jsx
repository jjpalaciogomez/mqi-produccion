// ----- Configuración · Órdenes técnicas (etapa 1) -----
// Catálogo técnico, plantillas por familia de producto × área y medidor de almacenamiento.
// Lo que se define aquí lo usan los diseñadores al elaborar las órdenes de producción por área.
import { useCallback, useEffect, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Cargando, Modal } from '../../ui.jsx'

export const TIPOS_CATALOGO = [
  ['material', 'Materiales'], ['referencia', 'Referencias'], ['color', 'Colores'], ['espesor', 'Espesores'],
  ['herraje', 'Herrajes'], ['acabado', 'Acabados'], ['unidad', 'Unidades de medida'],
]
const NOMBRE_TIPO = Object.fromEntries(TIPOS_CATALOGO)
const TIPOS_CAMPO = [['texto', 'Texto'], ['numero', 'Número'], ['medidas', 'Medidas (ancho × alto × fondo)'], ['catalogo', 'Lista del catálogo']]
const REGLAS = [['obligatorio', 'Obligatorio'], ['opcional', 'Opcional'], ['no_aplica', 'No aplica']]
const LIMITE_GRATIS = 1024 ** 3 // 1 GB de archivos en el plan gratuito de Supabase

export default function OrdenesTecnicas() {
  const [tab, setTab] = useState('catalogo')
  const [d, setD] = useState(null)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const cargar = useCallback(async () => {
    try {
      const [cat, plantillas, areas, productos, uso] = await Promise.all([
        q(sb.from('catalogo_tecnico').select('*').order('tipo').order('orden').order('nombre')),
        q(sb.from('plantillas_op').select('*').order('familia').order('area')),
        q(sb.from('areas').select('codigo, nombre').order('codigo')),
        q(sb.from('productos').select('familia').eq('activo', true)),
        q(sb.rpc('uso_almacenamiento')),
      ])
      setD({ cat, plantillas, areas, familias: [...new Set(productos.map((p) => p.familia).filter(Boolean))].sort(), uso })
      setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['catalogo_tecnico', 'plantillas_op'])

  if (!d) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  const ctx = { d, setError, setOk, recargar: cargar }
  return (
    <div className="pagos">
      <div className="titulo-pagina"><h1>Órdenes técnicas</h1></div>
      <p className="tenue" style={{ marginTop: -4 }}>Parámetros que usan los diseñadores para elaborar las órdenes de producción por área. Las familias salen de Productos y rutas; las áreas, del catálogo de áreas.</p>
      <div className="segmentado pestañas" style={{ marginBottom: 10 }}>
        {[['catalogo', 'Catálogo técnico'], ['plantillas', 'Plantillas por familia y área'], ['espacio', 'Almacenamiento']].map(([k, t]) => (
          <button key={k} className={tab === k ? 'sel' : ''} onClick={() => { setTab(k); setError(''); setOk('') }}>{t}</button>
        ))}
      </div>
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
      {tab === 'catalogo' && <Catalogo {...ctx} />}
      {tab === 'plantillas' && <Plantillas {...ctx} />}
      {tab === 'espacio' && <Espacio uso={d.uso} />}
    </div>
  )
}

// ---------- Catálogo técnico ----------
function Catalogo({ d, setError, setOk, recargar }) {
  const [tipo, setTipo] = useState('material')
  const [verInactivos, setVerInactivos] = useState(false)
  const [edit, setEdit] = useState(null)
  const materiales = d.cat.filter((c) => c.tipo === 'material')
  const filas = d.cat.filter((c) => c.tipo === tipo && (verInactivos || c.activo))
  const nombreMaterial = (id) => materiales.find((m) => m.id === id)?.nombre
  const guardar = async (e) => {
    e.preventDefault(); setError(''); setOk('')
    try {
      const nombre = edit.nombre.trim()
      if (!nombre) throw new Error('Escribe el nombre.')
      const fila = { tipo, nombre, codigo: edit.codigo?.trim() || null, detalle: edit.detalle?.trim() || null, orden: Number(edit.orden) || 0,
        activo: edit.activo !== false, atributos: tipo === 'referencia' ? { material: edit.material || null } : (edit.atributos || {}), actualizado: new Date().toISOString() }
      if (edit.id) await q(sb.from('catalogo_tecnico').update(fila).eq('id', edit.id))
      else await q(sb.from('catalogo_tecnico').insert(fila))
      setOk(`${NOMBRE_TIPO[tipo]}: «${nombre}» guardado.`); setEdit(null); recargar()
    } catch (err) { setError(err.message.includes('duplicate') ? 'Ya existe un elemento con ese nombre en esta lista.' : err.message) }
  }
  const mover = async (c, dir) => {
    const lista = d.cat.filter((x) => x.tipo === tipo).sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es'))
    const i = lista.findIndex((x) => x.id === c.id), j = i + dir
    if (j < 0 || j >= lista.length) return
    const nueva = [...lista]; nueva.splice(j, 0, nueva.splice(i, 1)[0])
    try { await Promise.all(nueva.map((x, k) => (x.orden !== k + 1 ? q(sb.from('catalogo_tecnico').update({ orden: k + 1 }).eq('id', x.id)) : null))); recargar() } catch (e) { setError(e.message) }
  }
  const activar = async (c) => { try { await q(sb.from('catalogo_tecnico').update({ activo: !c.activo }).eq('id', c.id)); recargar() } catch (e) { setError(e.message) } }
  return (
    <div>
      <div className="barra-horas">
        <select value={tipo} onChange={(e) => setTipo(e.target.value)}>{TIPOS_CATALOGO.map(([k, t]) => <option key={k} value={k}>{t} ({d.cat.filter((c) => c.tipo === k && c.activo).length})</option>)}</select>
        <label className="pequeño" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={verInactivos} onChange={(e) => setVerInactivos(e.target.checked)} /> Ver inactivos</label>
        <button className="btn btn-sm empuja" onClick={() => { setError(''); setEdit({ nombre: '', codigo: '', detalle: '', orden: filas.length + 1, activo: true }) }}>+ Agregar a {NOMBRE_TIPO[tipo].toLowerCase()}</button>
      </div>
      {!filas.length ? <div className="vacio">Todavía no hay {NOMBRE_TIPO[tipo].toLowerCase()}. Agrégalos con el botón de arriba.</div> : (
        <div className="tabla-cont"><table className="tabla tabla-click" style={{ maxWidth: 900 }}>
          <thead><tr><th>Orden</th><th>Nombre</th><th>Código</th>{tipo === 'referencia' && <th>Material</th>}<th>Detalle</th><th>Activo</th><th /></tr></thead>
          <tbody>{filas.map((c) => (
            <tr key={c.id} className={c.activo ? '' : 'omitida'} onClick={() => { setError(''); setEdit({ ...c, material: c.atributos?.material || '' }) }}>
              <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}><button className="btn-mini" onClick={() => mover(c, -1)} title="Subir">↑</button> <button className="btn-mini" onClick={() => mover(c, 1)} title="Bajar">↓</button></td>
              <td><b>{c.nombre}</b></td><td className="tenue">{c.codigo}</td>
              {tipo === 'referencia' && <td>{nombreMaterial(c.atributos?.material) || <span className="tenue">—</span>}</td>}
              <td className="tenue">{c.detalle}</td>
              <td onClick={(e) => e.stopPropagation()}><button className="btn-link" onClick={() => activar(c)}>{c.activo ? 'Sí' : 'No'}</button></td>
              <td className="tenue pequeño">Editar</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {edit && <Modal titulo={`${edit.id ? 'Editar' : 'Agregar'} · ${NOMBRE_TIPO[tipo]}`} onClose={() => setEdit(null)} ancho={620}>
        <form onSubmit={guardar}>
          <div className="fila3">
            <label>Nombre *<input value={edit.nombre} onChange={(e) => setEdit({ ...edit, nombre: e.target.value })} autoFocus required placeholder={tipo === 'espesor' ? 'Ej. 18 mm' : tipo === 'color' ? 'Ej. Blanco' : ''} /></label>
            <label>Código<input value={edit.codigo || ''} onChange={(e) => setEdit({ ...edit, codigo: e.target.value })} /></label>
            {tipo === 'referencia' && <label>Material<select value={edit.material || ''} onChange={(e) => setEdit({ ...edit, material: e.target.value })}><option value="">—</option>{materiales.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}</select></label>}
            <label>Activo<select value={edit.activo === false ? 'No' : 'Sí'} onChange={(e) => setEdit({ ...edit, activo: e.target.value === 'Sí' })}><option>Sí</option><option>No</option></select></label>
          </div>
          <label style={{ display: 'block', marginTop: 10 }}>Detalle (descripción, proveedor, norma…)<input value={edit.detalle || ''} onChange={(e) => setEdit({ ...edit, detalle: e.target.value })} style={{ width: '100%' }} /></label>
          <p className="tenue pequeño">Desactivar un elemento lo saca de las listas nuevas sin borrar las órdenes que ya lo usan.</p>
          <div className="acciones"><button type="button" className="btn btn-sec" onClick={() => setEdit(null)}>Cancelar</button><button className="btn btn-ok">Guardar</button></div>
        </form>
      </Modal>}
    </div>
  )
}

// ---------- Plantillas por familia × área ----------
const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)

function Plantillas({ d, setError, setOk, recargar }) {
  const [edit, setEdit] = useState(null)
  const [nueva, setNueva] = useState({ familia: d.familias[0] || '', area: '' })
  const nombreArea = (c) => d.areas.find((a) => a.codigo === c)?.nombre || c
  const crear = () => {
    if (!nueva.familia || !nueva.area) return setError('Elige la familia y el área.')
    if (d.plantillas.some((p) => p.familia === nueva.familia && p.area === nueva.area)) return setError('Ya existe una plantilla para esa familia y área: ábrela de la lista.')
    setError(''); setEdit({ familia: nueva.familia, area: nueva.area, nombre: `${nueva.familia} · ${nombreArea(nueva.area)}`, campos: [], checklist: [], paginas: [], activo: true })
  }
  return (
    <div>
      <p className="tenue">Cada plantilla define, para una familia de producto en un área, qué datos técnicos pide la orden (obligatorios, opcionales o que no aplican), el checklist de validación y las páginas que el sistema propone.</p>
      <div className="tabla-cont"><table className="tabla tabla-click" style={{ maxWidth: 900 }}>
        <thead><tr><th>Familia</th><th>Área</th><th>Nombre</th><th className="num">Campos (oblig.)</th><th className="num">Checklist</th><th className="num">Páginas</th><th>Activa</th></tr></thead>
        <tbody>{d.plantillas.map((p) => (
          <tr key={p.id} className={p.activo ? '' : 'omitida'} onClick={() => { setError(''); setEdit(JSON.parse(JSON.stringify(p))) }}>
            <td><b>{p.familia}</b></td><td>{nombreArea(p.area)}</td><td className="tenue">{p.nombre}</td>
            <td className="num">{p.campos.length} ({p.campos.filter((c) => c.regla === 'obligatorio').length})</td><td className="num">{p.checklist.length}</td><td className="num">{p.paginas.length}</td>
            <td>{p.activo ? 'Sí' : 'No'}</td>
          </tr>))}</tbody>
      </table></div>
      <div className="barra-horas" style={{ marginTop: 12 }}>
        <b className="pequeño">Nueva plantilla:</b>
        <select value={nueva.familia} onChange={(e) => setNueva({ ...nueva, familia: e.target.value })}>{d.familias.map((f) => <option key={f}>{f}</option>)}</select>
        <select value={nueva.area} onChange={(e) => setNueva({ ...nueva, area: e.target.value })}><option value="">— área —</option>{d.areas.map((a) => <option key={a.codigo} value={a.codigo}>{a.nombre}</option>)}</select>
        <button className="btn btn-sm" onClick={crear}>+ Crear plantilla</button>
      </div>
      {edit && <EditorPlantilla p={edit} d={d} nombreArea={nombreArea} setError={setError} setOk={setOk} recargar={recargar} onClose={() => setEdit(null)} />}
    </div>
  )
}

function Filas({ titulo, ayuda, filas, setFilas, nueva, columnas }) {
  const mover = (i, dir) => { const j = i + dir; if (j < 0 || j >= filas.length) return; const n = [...filas]; n.splice(j, 0, n.splice(i, 1)[0]); setFilas(n) }
  const cambiar = (i, k, v) => setFilas(filas.map((f, x) => (x === i ? { ...f, [k]: v } : f)))
  return (
    <div style={{ marginTop: 14 }}>
      <div className="barra-horas"><h3 style={{ margin: 0 }}>{titulo}</h3><span className="tenue pequeño">{ayuda}</span>
        <button type="button" className="btn btn-sec btn-sm empuja" onClick={() => setFilas([...filas, nueva()])}>+ Agregar</button></div>
      {!filas.length ? <p className="tenue pequeño">Ninguno todavía.</p> : (
        <table className="tabla"><tbody>{filas.map((f, i) => (
          <tr key={i}>
            <td style={{ whiteSpace: 'nowrap', width: 1 }}><button type="button" className="btn-mini" onClick={() => mover(i, -1)}>↑</button> <button type="button" className="btn-mini" onClick={() => mover(i, 1)}>↓</button></td>
            {columnas(f, (k, v) => cambiar(i, k, v))}
            <td style={{ width: 1 }}><button type="button" className="btn-link peligro" onClick={() => setFilas(filas.filter((_, x) => x !== i))}>Quitar</button></td>
          </tr>))}</tbody></table>
      )}
    </div>
  )
}

function EditorPlantilla({ p: inicial, d, nombreArea, setError, setOk, recargar, onClose }) {
  const [p, setP] = useState(inicial)
  const [err, setErr] = useState('')
  const tiposCat = TIPOS_CATALOGO.filter(([k]) => k !== 'unidad')
  const unidades = d.cat.filter((c) => c.tipo === 'unidad' && c.activo)
  const guardar = async (e) => {
    e.preventDefault(); setErr('')
    try {
      const campos = p.campos.map((c) => ({ ...c, etiqueta: (c.etiqueta || '').trim(), clave: c.clave || slug(c.etiqueta) }))
      if (campos.some((c) => !c.etiqueta)) throw new Error('Cada campo necesita un nombre.')
      if (new Set(campos.map((c) => c.clave)).size !== campos.length) throw new Error('Hay dos campos con el mismo nombre.')
      if (campos.some((c) => c.tipo === 'catalogo' && !c.catalogo)) throw new Error('Elige de qué lista del catálogo sale cada campo de tipo «Lista del catálogo».')
      const fila = { familia: p.familia, area: p.area, nombre: p.nombre?.trim() || null, campos,
        checklist: p.checklist.filter((c) => (c.texto || '').trim()).map((c) => ({ ...c, texto: c.texto.trim() })),
        paginas: p.paginas.filter((c) => (c.nombre || '').trim()).map((c) => ({ nombre: c.nombre.trim() })), activo: p.activo !== false, actualizado: new Date().toISOString() }
      if (p.id) await q(sb.from('plantillas_op').update(fila).eq('id', p.id)); else await q(sb.from('plantillas_op').insert(fila))
      setError(''); setOk(`Plantilla ${p.familia} · ${nombreArea(p.area)} guardada.`); onClose(); recargar()
    } catch (x) { setErr(x.message) }
  }
  const eliminar = async () => {
    if (!window.confirm(`¿Eliminar la plantilla ${p.familia} · ${nombreArea(p.area)}? Las órdenes ya creadas no se afectan; para dejar de usarla sin borrarla, márcala como inactiva.`)) return
    try { await q(sb.from('plantillas_op').delete().eq('id', p.id)); setOk('Plantilla eliminada.'); onClose(); recargar() } catch (x) { setErr(x.message) }
  }
  return (
    <Modal titulo={`Plantilla · ${p.familia} · ${nombreArea(p.area)}`} onClose={onClose} ancho={980}>
      <form onSubmit={guardar}>
        <div className="fila3">
          <label>Nombre<input value={p.nombre || ''} onChange={(e) => setP({ ...p, nombre: e.target.value })} /></label>
          <label>Activa<select value={p.activo === false ? 'No' : 'Sí'} onChange={(e) => setP({ ...p, activo: e.target.value === 'Sí' })}><option>Sí</option><option>No</option></select></label>
        </div>
        <Filas titulo="Campos técnicos" ayuda="Lo que el diseñador llena como dato (no como texto en una imagen). Obligatorio = no se puede enviar a revisión sin él."
          filas={p.campos} setFilas={(campos) => setP({ ...p, campos })} nueva={() => ({ etiqueta: '', tipo: 'texto', regla: 'obligatorio' })}
          columnas={(c, set) => <>
            <td><input value={c.etiqueta || ''} placeholder="Ej. Referencia del tablero" onChange={(e) => set('etiqueta', e.target.value)} style={{ width: '100%', minWidth: 180 }} /></td>
            <td><select value={c.tipo} onChange={(e) => set('tipo', e.target.value)}>{TIPOS_CAMPO.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></td>
            <td>{c.tipo === 'catalogo'
              ? <select value={c.catalogo || ''} onChange={(e) => set('catalogo', e.target.value)}><option value="">— lista —</option>{tiposCat.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
              : ['numero', 'medidas'].includes(c.tipo)
                ? <select value={c.unidad || ''} onChange={(e) => set('unidad', e.target.value)}><option value="">— unidad —</option>{unidades.map((u) => <option key={u.id} value={u.codigo || u.nombre}>{u.codigo || u.nombre}</option>)}</select>
                : <span className="tenue">—</span>}</td>
            <td><select value={c.regla} onChange={(e) => set('regla', e.target.value)}>{REGLAS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></td>
          </>} />
        <Filas titulo="Checklist de validación" ayuda="Lo que el revisor confirma antes de aprobar (render, plano, tabla de materiales…)."
          filas={p.checklist} setFilas={(checklist) => setP({ ...p, checklist })} nueva={() => ({ texto: '', regla: 'obligatorio' })}
          columnas={(c, set) => <>
            <td><input value={c.texto || ''} placeholder="Ej. Plano con medidas" onChange={(e) => set('texto', e.target.value)} style={{ width: '100%', minWidth: 260 }} /></td>
            <td><select value={c.regla} onChange={(e) => set('regla', e.target.value)}>{REGLAS.filter(([k]) => k !== 'no_aplica').map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></td>
          </>} />
        <Filas titulo="Páginas predeterminadas" ayuda="Las páginas que el sistema crea al abrir una orden de esta familia y área."
          filas={p.paginas} setFilas={(paginas) => setP({ ...p, paginas })} nueva={() => ({ nombre: '' })}
          columnas={(c, set) => <td><input value={c.nombre || ''} placeholder="Ej. Planos y despiece" onChange={(e) => set('nombre', e.target.value)} style={{ width: '100%', minWidth: 260 }} /></td>} />
        <Aviso>{err}</Aviso>
        <div className="acciones">
          {p.id && <button type="button" className="btn-link peligro" style={{ marginRight: 'auto' }} onClick={eliminar}>Eliminar plantilla</button>}
          <button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn btn-ok">Guardar plantilla</button>
        </div>
      </form>
    </Modal>
  )
}

// ---------- Almacenamiento ----------
const mb = (b) => (b / 1048576).toLocaleString('es-CO', { maximumFractionDigits: 1 })
function Espacio({ uso }) {
  const pct = Math.min(100, (uso.archivos_bytes / LIMITE_GRATIS) * 100)
  const tono = pct >= 80 ? 'bad' : pct >= 60 ? 'warn' : 'ok'
  return (
    <div style={{ maxWidth: 640 }}>
      <div className="kpis">
        <div className={`kpi kpi-${tono}`}><span>Imágenes y archivos</span><b>{mb(uso.archivos_bytes)} MB <small>de 1.024 MB</small></b></div>
        <div className="kpi"><span>Archivos guardados</span><b>{uso.archivos_n}</b></div>
        <div className="kpi"><span>Base de datos</span><b>{mb(uso.base_bytes)} MB <small>de 500 MB</small></b></div>
      </div>
      <div className="barra" title={`${pct.toFixed(1)} %`}><div className="barra-relleno" style={{ width: `${pct}%` }} /><span>{pct.toFixed(1)} %</span></div>
      <p className="tenue pequeño">Plan gratuito de Supabase: 1 GB de archivos y 500 MB de base de datos. Las imágenes se comprimen al subirlas (unas 3.000 caben en 1 GB). Cuando pase del 80 %, conviene pasar las imágenes a Cloudflare R2 (10 GB gratis) o al plan Pro.</p>
    </div>
  )
}

// ----- Módulo Cotizaciones · Etapa 4 -----
// Lista, editor (ítems por unidad → áreas con horas y materiales, terceros, instalación), estados,
// versiones, clonar, historial y los dos informes (cliente y costeo interno).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import { leerTodo, sinTildes } from '../inventario/util.js'
import { calcularCotizacion, calcularParte, AREA_TERCEROS, AREA_INSTALACION, TIPOS_RECARGO } from '../../cotizacion/calculo.js'
import { abrirInforme } from '../../cotizacion/informes.js'
import { CONDICIONES_BASE, BANCO_BASE, EMPRESA_BASE, VIGENCIA_BASE, AREAS_NO_COTIZAN } from '../../cotizacion/textos.js'
import { DetalleOp } from './Anteriores.jsx'

const pesos = (v) => (v === null || v === undefined || v === '' || isNaN(v) ? '' : '$' + Math.round(Number(v)).toLocaleString('es-CO'))
const cant = (v) => (v === null || v === undefined || v === '' ? '' : Number(v).toLocaleString('es-CO', { maximumFractionDigits: 3 }))
const fechaTxt = (f) => (f ? new Date(f + 'T12:00:00').toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '')
const uid = () => Math.random().toString(36).slice(2, 10)
const ir = (r) => { window.location.hash = r }


export const ESTADOS_COT = {
  borrador: ['Borrador', 'muted'], enviada: ['Enviada', 'info'], aprobada: ['Aprobada', 'ok'],
  rechazada: ['Rechazada', 'warn'], en_op: ['En OP', 'ok'], anulada: ['Anulada', 'bad'],
}
const numTxt = (c) => `${c.numero}${c.version > 1 ? ' v' + c.version : ''}`
const est = (e) => ESTADOS_COT[e] || ['Programa anterior', 'muted']

// ----- Cotizaciones del programa anterior: se abren con el mismo editor, solo para consulta -----
// Ruta: /cotizaciones/ant-<número>-<versión>  (sin versión: la última)
const ANT = /^ant-(\d+)(?:-(\d+))?$/
export const idAnt = (numero, version) => `ant-${numero}${version ? '-' + version : ''}`
const p100 = (v) => (v === null || v === undefined || v === '' ? 0 : Math.abs(v) > 0 && Math.abs(v) <= 1 ? v * 100 : Number(v))
// El cliente: el tercero enlazado o el texto que traía (un código numérico suelto no dice nada)
const clienteTexto = (x) => (x.cliente && !/^\d+$/.test(x.cliente) ? x.cliente : '')
function desdeAnterior(r, materiales = []) {
  const porCodigo = Object.fromEntries(materiales.map((m) => [m.codigo, m]))
  const dias = r.fecha && r.vigencia ? Math.round((new Date(r.vigencia) - new Date(r.fecha)) / 864e5) : null
  return {
    anterior: true, id: idAnt(r.numero, r.version || 1), numero: r.numero, version: r.version || 1, estado: r.activo === false ? 'anulada' : 'anterior',
    fecha: r.fecha, vigencia_dias: dias, nombre: r.nombre || '', descripcion: r.descripcion || '', tercero_id: r.tercero_id, cliente_texto: clienteTexto(r),
    op_numero: r.op || null, diseno: r.diseno || 0, transporte: r.transporte || 0,
    instalacion: r.instalacion ? { incluir: true, fijo: Number(r.instalacion), lineas: [], materiales: [] } : null,
    items: (r.detalle || []).map((e, i) => ({
      id: 'a' + i, nombre: e.nombre || '', descripcion: e.descripcion || '', cantidad: e.cantidad ?? 1,
      areas: (e.areas || []).map((a) => ({
        area: a.area, horas: a.horas ?? 0, terceros: [],
        // El programa anterior guardaba el CIF como fracción (0,716 = 71,6 %)
        factores: { valor_hora: a.valor_hora ?? 0, factor_indirecto: Math.round((a.cif || 0) * 10000) / 100, desperdicio: p100(a.desperdicio), rentabilidad: p100(a.rentabilidad) },
        materiales: (a.materiales || []).map((m) => ({ material_id: porCodigo[m.codigo]?.id || null, codigo: m.codigo, nombre: m.nombre, unidad: porCodigo[m.codigo]?.unidad || '', cantidad: m.cantidad ?? 0, precio: m.precio ?? 0 })),
      })),
    })),
    factores: { areas: {}, iva: 19, pct_intervencion: 15, recargos: {} },
  }
}

// Factores vigentes (Configuración → Factores para cotizar + recargos de nómina): foto que se guarda en cada cotización
// Las condiciones, la vigencia y los datos del pie del informe también salen de Configuración (no se editan en la cotización)
async function factoresVigentes() {
  const [aj, rec] = await Promise.all([q(sb.from('ajustes').select('valor').eq('clave', 'cotizacion').maybeSingle()), sb.rpc('cot_recargos')])
  const v = aj?.valor || {}
  const areas = Object.fromEntries(Object.entries(v.areas || {}).filter(([k]) => !AREAS_NO_COTIZAN.includes(k)))
  return { areas, iva: v.iva ?? 19, pct_intervencion: v.pct_intervencion ?? 15, recargos: rec.data || {}, tomados: new Date().toISOString(),
    informe: { banco: v.banco ?? BANCO_BASE, empresa: v.empresa ?? EMPRESA_BASE },
    _condiciones: v.condiciones ?? CONDICIONES_BASE, _vigencia: v.vigencia_dias ?? VIGENCIA_BASE }
}
// Separa lo que va a la cotización (condiciones, vigencia) de la foto de factores
const separar = (f) => { const { _condiciones, _vigencia, ...factores } = f; return { factores, condiciones: _condiciones, vigencia: _vigencia } }

// =================== Lista ===================
export function ListaCotizaciones({ perfil }) {
  const [lista, setLista] = useState(null)
  const [error, setError] = useState('')
  const [estado, setEstado] = useState('todas')
  const [buscar, setBuscar] = useState('')
  const [terN, setTerN] = useState({})
  const [conAnt, setConAnt] = useState(true)
  const [ant, setAnt] = useState(null)
  const [verTodas, setVerTodas] = useState(false)
  const cargar = useCallback(async () => {
    try {
      const [c, t] = await Promise.all([
        leerTodo('cotizaciones', 'id, numero, version, estado, fecha, nombre, tercero_id, comercial, total, op_numero, actualizado', 'numero', 'version'),
        leerTodo('terceros', 'id, nombre')])
      setLista(c.reverse()); setTerN(Object.fromEntries(t.map((x) => [x.id, x.nombre]))); setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  // Las del programa anterior (con su total calculado igual que en el editor)
  useEffect(() => {
    if (!conAnt || ant) return
    leerTodo('cot_anteriores', 'id, numero, version, fecha, vigencia, nombre, cliente, tercero_id, op, activo, diseno, transporte, instalacion, detalle', 'numero', 'version')
      .then((xs) => setAnt(xs.reverse().map((r) => { const c = desdeAnterior(r); const k = calcularCotizacion(c); delete c.items; return { ...c, total: k.total } })))
      .catch((e) => setError(e.message))
  }, [conAnt, ant])
  if (!lista) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>
  const palabras = sinTildes(buscar).split(/\s+/).filter(Boolean)
  const coincide = (c) => palabras.every((p) => sinTildes(`${c.numero} ${c.nombre} ${terN[c.tercero_id] || c.cliente_texto || ''} ${c.comercial || ''} ${c.op_numero ? 'op ' + c.op_numero : ''}`).includes(p))
  const filtrada = [
    ...lista.filter((c) => estado === 'todas' || (estado === 'activas' ? ['borrador', 'enviada', 'aprobada'].includes(c.estado) : c.estado === estado)),
    ...(conAnt && ant ? ant.filter((c) => ['todas', 'activas', 'anterior'].includes(estado) || c.estado === estado) : []),
  ].filter(coincide)
  const MAX = 300
  return (
    <div className="pagos">
      <div className="titulo-pagina"><h1>Cotizaciones</h1><button className="btn" onClick={() => ir('/cotizaciones/nueva')}>+ Nueva cotización</button></div>
      <div className="filtros">
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="todas">Todas</option>
          <option value="activas">Pendientes (sin pasar a OP)</option>
          {['borrador', 'rechazada', 'en_op'].map((k) => <option key={k} value={k}>{ESTADOS_COT[k][0]}</option>)}
          {conAnt && <option value="anterior">Solo del programa anterior</option>}
        </select>
        <input className="buscar" placeholder="Buscar número, proyecto, cliente, comercial, OP…" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        <label className="check"><input type="checkbox" checked={conAnt} onChange={(e) => { setConAnt(e.target.checked); if (!e.target.checked && estado === 'anterior') setEstado('activas') }} /> Ver también las del programa anterior</label>
      </div>
      <Aviso>{error}</Aviso>
      {conAnt && !ant && !error && <p className="tenue pequeño">Cargando las del programa anterior…</p>}
      {filtrada.length === 0 ? <div className="vacio">{lista.length || ant?.length ? 'Ninguna cotización coincide.' : 'Aún no hay cotizaciones. Crea la primera con "+ Nueva cotización".'}</div> : <>
        <table className="tabla tabla-click">
          <thead><tr><th className="num">N.º</th><th>Fecha</th><th>Proyecto</th><th>Cliente</th><th>Comercial</th><th className="num">Total</th><th>Estado</th></tr></thead>
          <tbody>{(verTodas ? filtrada : filtrada.slice(0, MAX)).map((c) => (
            <tr key={c.id} onClick={() => ir('/cotizaciones/' + c.id)}>
              <td className="num"><b>{numTxt(c)}</b></td><td className="pequeño">{fechaTxt(c.fecha)}</td><td><b>{c.nombre}</b></td>
              <td className="pequeño">{terN[c.tercero_id] || c.cliente_texto || ''}</td><td className="pequeño">{c.comercial}</td><td className="num">{pesos(c.total)}</td>
              <td><Badge tone={est(c.estado)[1]}>{est(c.estado)[0]}</Badge>{c.op_numero && <span className="pequeño"> OP {c.op_numero}</span>}</td>
            </tr>
          ))}</tbody>
        </table>
        {!verTodas && filtrada.length > MAX && <p className="tenue pequeño">Mostrando {MAX} de {filtrada.length}. Usa el buscador o <button className="btn-link" onClick={() => setVerTodas(true)}>ver todas</button>.</p>}
      </>}
    </div>
  )
}

// =================== Editor ===================
export function EditorCotizacion({ id, perfil }) {
  const gestor = ['admin', 'direccion'].includes(perfil.rol)
  const [cot, setCot] = useState(null)
  const [base, setBase] = useState(null) // datos de apoyo
  const [error, setError] = useState(''), [ok, setOk] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [sucio, setSucio] = useState(false)
  const [historial, setHistorial] = useState(false)
  const [borrar, setBorrar] = useState(false)
  const [aOP, setAOP] = useState(false)
  const [versiones, setVersiones] = useState([])
  const [sel, setSel] = useState(0) // ítem abierto a la derecha (número) o 'inst'
  const [verOp, setVerOp] = useState(null)
  const mAnt = id.match(ANT)

  const cargar = useCallback(async () => {
    try {
      const [terceros, lugares, contactos, materiales, areas, unidades] = await Promise.all([
        leerTodo('terceros', 'id, nombre, nombre_comercial, documento, dv, tipo_doc, es_cliente, es_proveedor, activo, direccion, municipio, telefono, email'),
        q(sb.from('lugares').select('id, nombre, direccion, municipio, tercero_id, activo').order('nombre')),
        leerTodo('tercero_contactos', 'id, tercero_id, nombre, cargo, telefono, email, principal', 'nombre'),
        leerTodo('inv_materiales', 'id, codigo, nombre, unidad, categoria, precio_ultimo, fecha_precio, es_servicio, activo'),
        q(sb.from('areas').select('codigo, nombre').order('nombre')),
        q(sb.from('inv_unidades').select('codigo, nombre')),
      ])
      setBase({ terceros, lugares, contactos, materiales, areas, unidades })
      if (mAnt) {
        let c = sb.from('cot_anteriores').select('*').eq('numero', Number(mAnt[1]))
        if (mAnt[2]) c = c.eq('version', Number(mAnt[2]))
        const [r] = await q(c.order('version', { ascending: false }).limit(1))
        if (!r) throw new Error(`No se encontró la cotización ${mAnt[1]} del programa anterior.`)
        // Condiciones y pie del informe: los de Configuración (el programa anterior no los guardaba en la cotización)
        const x = separar(await factoresVigentes())
        const ca = desdeAnterior(r, materiales)
        setCot({ ...ca, condiciones: x.condiciones, factores: { ...ca.factores, informe: x.factores.informe } })
        const vs = await q(sb.from('cot_anteriores').select('version, activo').eq('numero', r.numero).order('version'))
        setVersiones(vs.map((v) => ({ id: idAnt(r.numero, v.version), version: v.version, estado: v.activo === false ? 'anulada' : 'anterior' })))
      } else if (id === 'nueva') {
        const { factores, condiciones, vigencia } = separar(await factoresVigentes())
        setCot({ estado: 'borrador', fecha: new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10), vigencia_dias: vigencia, nombre: '', descripcion: '', condiciones,
          contacto: '', tercero_id: null, lugar_id: null, ot_numero: '', items: [], instalacion: null, transporte: 0, diseno: 0, factores, comercial: perfil.nombre || '' })
      } else {
        const c = await q(sb.from('cotizaciones').select('*').eq('id', id).single())
        setCot(c)
        setVersiones(await q(sb.from('cotizaciones').select('id, version, estado, total').eq('numero', c.numero).order('version')))
      }
      setSucio(false); setError('')
    } catch (e) { setError(e.message) }
  }, [id, perfil.nombre]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { cargar() }, [cargar])

  // Aviso al salir con cambios sin guardar
  const sucioRef = useRef(false); sucioRef.current = sucio
  useEffect(() => {
    const f = (e) => { if (sucioRef.current) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', f); return () => window.removeEventListener('beforeunload', f)
  }, [])

  const calc = useMemo(() => (cot ? calcularCotizacion(cot) : null), [cot])
  if (!cot || !base) return <><Aviso>{error}</Aviso>{!error && <Cargando />}</>

  const anterior = !!cot.anterior
  const editable = anterior ? false : gestor ? !['en_op', 'anulada'].includes(cot.estado) : ['borrador', 'enviada', 'rechazada'].includes(cot.estado)
  const set = (k, v) => { setCot((c) => ({ ...c, [k]: v })); setSucio(true); setOk('') }
  const setItems = (fn) => set('items', fn(cot.items || []))
  const cliente = base.terceros.find((t) => t.id === cot.tercero_id)
  const sedes = base.lugares.filter((l) => l.tercero_id && l.tercero_id === cot.tercero_id)
  const contactos = base.contactos.filter((c) => c.tercero_id === cot.tercero_id)

  const filaGuardar = (c, conNumero = false) => {
    const r = calcularCotizacion(c)
    const { id: _i, numero, version, creado, creado_por, actualizado, actualizado_por, aprobada_por, aprobada_en, ...resto } = c
    return { ...resto, ...(conNumero ? { numero, version } : {}), subtotal: r.completa ? r.subtotal : null, iva: r.completa ? r.iva : null, total: r.completa ? r.total : null }
  }
  const guardar = async (cambios = {}) => {
    setError(''); setOk('')
    const c = { ...cot, ...cambios }
    if (!String(c.nombre || '').trim()) return setError('Escribe el nombre del proyecto.'), false
    setGuardando(true)
    try {
      if (!c.id) {
        const [n] = await q(sb.from('cotizaciones').insert(filaGuardar(c)).select('id, numero'))
        setSucio(false); setGuardando(false); ir('/cotizaciones/' + n.id); return true
      }
      const [n] = await q(sb.from('cotizaciones').update(filaGuardar(c)).eq('id', c.id).select('*'))
      if (!n) throw new Error('No se pudo guardar: la cotización ya no se puede editar con tu usuario (revisa el estado).')
      setCot(n); setSucio(false); setOk('Guardado.')
      setVersiones(await q(sb.from('cotizaciones').select('id, version, estado, total').eq('numero', n.numero).order('version')))
      setGuardando(false); return true
    } catch (e) { setError(e.message); setGuardando(false); return false }
  }
  const cambiarEstado = async (estado) => {
    if (estado === 'op') {
      if (!calc.completa || !cot.tercero_id || !cot.items.length) return setError('Para pasar a OP, la cotización necesita cliente, al menos un ítem y todos los factores de las áreas que usa.')
      if (sucio && !(await guardar())) return
      return setAOP(true)
    }
    await guardar({ estado })
  }
  const copiar = async (comoVersion) => {
    if (sucio && !(await guardar())) return
    setError('')
    try {
      const { id: _i, numero, version, estado, op_numero, orden_id, creado, creado_por, actualizado, actualizado_por, aprobada_por, aprobada_en, subtotal, iva, total, ...resto } = cot
      if (anterior) {
        // Del programa anterior: sale con los factores actuales de Configuración; la instalación era un valor fijo y se cotiza de nuevo
        delete resto.anterior; delete resto.cliente_texto
        resto.items = resto.items.map(({ id: _x, ...it }) => ({ ...it, id: uid(), areas: it.areas.map(({ factores: _f, ...a }) => a) }))
        resto.instalacion = null
      }
      const nueva = { ...resto, estado: 'borrador', fecha: new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10), comercial: comoVersion ? cot.comercial : (perfil.nombre || cot.comercial) }
      if (comoVersion) {
        const max = Math.max(...versiones.map((v) => v.version), cot.version)
        Object.assign(nueva, { numero: cot.numero, version: max + 1 })
      } else { const x = separar(await factoresVigentes()); Object.assign(nueva, { nombre: cot.nombre + (anterior ? '' : ' (copia)'), factores: x.factores, condiciones: x.condiciones, ...(anterior ? { vigencia_dias: x.vigencia } : {}) }) }
      const [n] = await q(sb.from('cotizaciones').insert(filaGuardar(nueva, comoVersion)).select('id'))
      ir('/cotizaciones/' + n.id)
    } catch (e) { setError(e.message) }
  }
  // Borrar: definitivo (con su historial). Gestor: cualquiera que no esté en OP. Comercial: sus borradores.
  const puedeBorrar = !anterior && !!cot.id && cot.estado !== 'en_op' && (gestor || (perfil.rol === 'comercial' && cot.estado === 'borrador'))
  const borrarCotizacion = async () => {
    setError('')
    try {
      const r = await q(sb.from('cotizaciones').delete().eq('id', cot.id).select('id'))
      if (!r.length) throw new Error('No se pudo borrar: tu usuario no tiene permiso para borrar esta cotización.')
      const otra = versiones.filter((v) => v.id !== cot.id).sort((a, b) => b.version - a.version)[0]
      setBorrar(false); setSucio(false)
      ir(otra ? '/cotizaciones/' + otra.id : '/cotizaciones')
    } catch (e) { setBorrar(false); setError(e.message) }
  }
  const actualizarPrecios = () => {
    const precio = Object.fromEntries(base.materiales.map((m) => [m.id, m.precio_ultimo]))
    const fix = (mats) => (mats || []).map((m) => (precio[m.material_id] != null ? { ...m, precio: precio[m.material_id] } : m))
    setCot((c) => ({ ...c, items: c.items.map((it) => ({ ...it, areas: it.areas.map((a) => ({ ...a, materiales: fix(a.materiales) })) })),
      instalacion: c.instalacion ? { ...c.instalacion, materiales: fix(c.instalacion.materiales) } : c.instalacion }))
    setSucio(true); setOk('Precios de materiales actualizados con el último precio de compra. Guarda para conservarlos.')
  }
  const actualizarFactores = async () => { const x = separar(await factoresVigentes()); setCot((c) => ({ ...c, factores: x.factores, condiciones: x.condiciones })); setSucio(true); setOk('Factores y condiciones actualizados con los de Configuración. Guarda para conservarlos.') }

  // Cambios de estado permitidos (un solo selector en vez de un botón por estado)
  // Solo dos salidas: pasar a OP (la aprobación) o rechazada por el cliente
  const abierta = ['borrador', 'enviada', 'aprobada'].includes(cot.estado)
  const transiciones = !cot.id || anterior || !abierta ? [] : [
    gestor && ['op', 'Pasar a OP'],
    editable && ['rechazada', 'Rechazada por el cliente'],
  ].filter(Boolean)
  const areasItem = base.areas.filter((a) => a.codigo !== AREA_INSTALACION && !AREAS_NO_COTIZAN.includes(a.codigo))
  return (
    <div className="pagos cot-editor">
      <div className="titulo-pagina">
        <h1>{cot.id ? `Cotización ${numTxt(cot)}` : 'Nueva cotización'} {cot.estado && <Badge tone={est(cot.estado)[1]}>{est(cot.estado)[0]}</Badge>}
          {cot.op_numero && (anterior ? <button className="btn-link pequeño" onClick={() => setVerOp(cot.op_numero)}>OP {cot.op_numero}</button> : cot.orden_id ? <a className="btn-link pequeño" href={'#/op/' + cot.orden_id}>OP {cot.op_numero} →</a> : <span className="pequeño">OP {cot.op_numero}</span>)}</h1>
        <button className="btn btn-sec" onClick={() => { if (!sucio || window.confirm('Hay cambios sin guardar. ¿Salir de todas formas?')) ir('/cotizaciones') }}>‹ Cotizaciones</button>
      </div>
      {versiones.length > 1 && (
        <div className="segmentado" style={{ marginBottom: 10 }}>{versiones.map((v) => (
          <button key={v.id} className={v.id === cot.id ? 'sel' : ''} onClick={() => v.id !== cot.id && (!sucio || window.confirm('Hay cambios sin guardar. ¿Cambiar de versión?')) && ir('/cotizaciones/' + v.id)}>
            v{v.version}{anterior ? (v.estado === 'anulada' ? ' · Anulada' : '') : ' · ' + est(v.estado)[0]}{v.total ? ' · ' + pesos(v.total) : ''}</button>
        ))}</div>
      )}
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
      {anterior && <Aviso tipo="info">Cotización del programa anterior, solo para consulta{cot.estado === 'anulada' ? ' (estaba anulada)' : ''}. Con "Clonar" creas una nueva con los factores actuales de Configuración.</Aviso>}
      {!editable && !anterior && <Aviso tipo="info">Esta cotización está {ESTADOS_COT[cot.estado][0].toLowerCase()} y no se puede editar{!gestor && cot.estado === 'aprobada' ? ' (solo el Administrador)' : ''}. Puedes crear una nueva versión o clonarla.</Aviso>}

      <div className="cot-layout">
        {/* ---------- Izquierda: datos del proyecto, valores, totales y acciones ---------- */}
        <aside className="cot-izq">
          <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0 }}>
            <Encabezado cot={cot} set={set} base={base} cliente={cliente} editable={editable} />
            <div className="form cot-valores">
              <label>Diseño<input type="number" min={0} step="any" value={cot.diseno ?? ''} onChange={(e) => set('diseno', e.target.value)} /></label>
              <label>Transporte<input type="number" min={0} step="any" value={cot.transporte ?? ''} onChange={(e) => set('transporte', e.target.value)} /></label>
              <label>Instalación<span className="cot-valor-calc">{cot.instalacion?.incluir ? pesos(calc.instalacion?.venta) : '—'} <button type="button" className="btn-link pequeño" onClick={() => setSel('inst')}>{cot.instalacion?.incluir || !editable ? 'Ver' : 'Agregar'}</button></span></label>
            </div>
          </fieldset>
          <Totales calc={calc} factores={cot.factores} />
          {transiciones.length > 0 && (
            <label className="cot-estado pequeño"><span>Estado</span>
              <select value="" onChange={(e) => e.target.value && cambiarEstado(e.target.value)}>
                <option value="">{est(cot.estado)[0]} — cambiar a…</option>
                {transiciones.map(([k, t]) => <option key={k + t} value={k}>{t}</option>)}
              </select>
            </label>
          )}
          <div className="cot-acciones">
            {editable && <button className="btn btn-sm cot-guardar" onClick={() => guardar()} disabled={guardando}>{guardando ? 'Guardando…' : cot.id ? 'Guardar' : 'Crear cotización'}</button>}
            <button className="btn btn-sec btn-sm c3" disabled={!calc.completa} title={calc.completa ? '' : 'Faltan factores'} onClick={() => abrirInforme('cliente', cot, calc, base)}>Informe al cliente</button>
            <button className="btn btn-sec btn-sm c3" disabled={!calc.completa} title={calc.completa ? '' : 'Faltan factores'} onClick={() => abrirInforme('costeo', cot, calc, base)}>Costeo interno</button>
            {cot.id && <>
              {!anterior && <button className="btn btn-sec btn-sm c2" onClick={() => copiar(true)}>Nueva versión</button>}
              <button className={'btn btn-sec btn-sm ' + (anterior ? 'c6' : 'c2')} onClick={() => copiar(false)} title={anterior ? 'Crea una cotización nueva con estos ítems y los factores actuales' : ''}>Clonar</button>
              {!anterior && <button className="btn btn-sec btn-sm c2" onClick={() => setHistorial(true)}>Historial</button>}
            </>}
            {editable && <button className="btn btn-sec btn-sm c3" onClick={actualizarPrecios} title="Toma el último precio de compra de cada material">Actualizar precios</button>}
            {editable && <button className="btn btn-sec btn-sm c3" onClick={actualizarFactores} title="Toma los factores y condiciones de Configuración">Actualizar factores</button>}
            {puedeBorrar && <button className="btn btn-peligro btn-sm c6" onClick={() => setBorrar(true)}>Borrar cotización</button>}
          </div>
          {sucio && <p className="tenue pequeño">Hay cambios sin guardar.</p>}
        </aside>

        {/* ---------- Derecha: ítems (uno a la vez) e instalación ---------- */}
        <section className="cot-der">
          <div className="cot-pestanas">
            {(cot.items || []).map((it, i) => (
              <button key={it.id || i} className={sel === i ? 'sel' : ''} onClick={() => setSel(i)} title={it.nombre}>
                <b>{i + 1}</b> {it.nombre || 'Ítem sin nombre'} <span className="tenue">{pesos(calc.items[i]?.total)}</span>
              </button>
            ))}
            {editable && <button className="cot-pestana-mas" onClick={() => { setItems((xs) => [...xs, { id: uid(), nombre: '', descripcion: '', cantidad: 1, areas: [] }]); setSel((cot.items || []).length) }}>+ Ítem</button>}
            <button className={'cot-pestana-inst' + (sel === 'inst' ? ' sel' : '')} onClick={() => setSel('inst')}>Instalación {cot.instalacion?.incluir ? <span className="tenue">{pesos(calc.instalacion?.venta)}</span> : ''}</button>
          </div>
          <fieldset disabled={!editable} style={{ border: 0, padding: 0, margin: 0 }}>
            {sel === 'inst'
              ? <Instalacion inst={cot.instalacion} calc={calc.instalacion} base={base} factores={cot.factores} onChange={(v) => set('instalacion', v)} />
              : (cot.items || [])[sel]
                ? (() => { const i = sel, it = cot.items[i]; return (
                  <Item key={it.id || i} it={it} n={i + 1} calc={calc.items[i]} base={base} areas={areasItem} factores={cot.factores}
                    onChange={(nv) => setItems((xs) => xs.map((x, j) => (j === i ? nv : x)))}
                    onQuitar={() => { if (window.confirm(`¿Quitar el ítem "${it.nombre || i + 1}"?`)) { setItems((xs) => xs.filter((_, j) => j !== i)); setSel(Math.max(0, i - 1)) } }}
                    onDuplicar={() => { setItems((xs) => [...xs.slice(0, i + 1), { ...JSON.parse(JSON.stringify(it)), id: uid(), nombre: it.nombre + ' (copia)' }, ...xs.slice(i + 1)]); setSel(i + 1) }}
                    onMover={(d) => { const k = i + d; if (k < 0 || k >= cot.items.length) return; setItems((xs) => { const ys = [...xs]; [ys[i], ys[k]] = [ys[k], ys[i]]; return ys }); setSel(k) }} />) })()
                : <div className="vacio">{editable ? 'Agrega el primer ítem con "+ Ítem". Horas y materiales se ingresan por una unidad.' : 'Sin ítems.'}</div>}
          </fieldset>
        </section>
      </div>
      {historial && <Historial cot={cot} onClose={() => setHistorial(false)} />}
      {aOP && <PasarAOP cot={cot} calc={calc} base={base} onClose={() => setAOP(false)} />}
      {borrar && (
        <Modal titulo={`Borrar la cotización ${numTxt(cot)}`} onClose={() => setBorrar(false)}>
          <p>Se borra <b>definitivamente</b> «{cot.nombre || 'sin nombre'}»{versiones.length > 1 ? ` (solo la versión ${cot.version}; las demás versiones se conservan)` : ''}, junto con su historial de cambios. <b>No se puede deshacer.</b></p>
          {cot.estado !== 'borrador' && <p className="tenue">Si solo quieres que no se use, puedes anularla: queda guardada para consulta.</p>}
          <div className="acciones">
            <button className="btn btn-sec" onClick={() => setBorrar(false)}>Cancelar</button>
            <button className="btn btn-peligro" onClick={borrarCotizacion}>Sí, borrar definitivamente</button>
          </div>
        </Modal>
      )}
      {verOp && <DetalleOp numero={verOp} terN={Object.fromEntries(base.terceros.map((t) => [t.id, t.nombre]))} onClose={() => setVerOp(null)} />}
    </div>
  )
}

// ---------- Encabezado ----------
function Encabezado({ cot, set, base, cliente, editable }) {
  const [buscar, setBuscar] = useState('')
  const pal = sinTildes(buscar).split(/\s+/).filter(Boolean)
  const lista = pal.length ? base.terceros.filter((t) => t.activo && t.es_cliente && pal.every((p) => sinTildes(`${t.nombre} ${t.nombre_comercial || ''} ${t.documento || ''}`).includes(p))).slice(0, 8) : []
  return (
    <div className="form cot-enc">
      <label>Cliente
        {cliente ? <span className="cot-cliente"><b>{cliente.nombre}</b> <span className="tenue pequeño">{cliente.documento}</span> {editable && <button type="button" className="btn-link" onClick={() => set('tercero_id', null)}>Cambiar</button>}</span>
          : cot.anterior ? <span className="cot-cliente">{cot.cliente_texto || '—'}</span>
          : <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Escribe para buscar el cliente…" />}
      </label>
      {!cliente && lista.length > 0 && <ul className="lista-simple">{lista.map((t) => (
        <li key={t.id}><button type="button" className="btn-link" onClick={() => {
          set('tercero_id', t.id); setBuscar('')
        }}>{t.nombre}</button> <span className="tenue pequeño">{t.documento}</span></li>
      ))}</ul>}
      {!cliente && !cot.anterior && pal.length > 0 && !lista.length && <p className="tenue pequeño">No se encontró. Créalo en Inventario → Clientes y proveedores.</p>}
      <label>Nombre del proyecto<input value={cot.nombre} onChange={(e) => set('nombre', e.target.value)} placeholder="Nombre del proyecto" /></label>
      <label>Descripción<textarea rows={2} value={cot.descripcion || ''} onChange={(e) => set('descripcion', e.target.value)} /></label>
      <div className="cot-num">
        <label>Fecha de cotización<input type="date" value={cot.fecha} onChange={(e) => set('fecha', e.target.value)} /></label>
        <label title="Las condiciones, la forma de pago y el pie del informe se toman de Configuración → Inventario y cotización">Vigencia (días)<input type="number" min={1} value={cot.vigencia_dias ?? ''} onChange={(e) => set('vigencia_dias', e.target.value)} /></label>
      </div>
    </div>
  )
}

// ---------- Ítem ----------
function Item({ it, n, calc, base, areas, factores, onChange, onQuitar, onDuplicar, onMover }) {
  const [verSel, setVer] = useState(0)
  const ver = Math.min(verSel, Math.max(0, it.areas.length - 1))
  const set = (k, v) => onChange({ ...it, [k]: v })
  const setArea = (i, v) => set('areas', it.areas.map((a, j) => (j === i ? v : a)))
  const usadas = it.areas.map((a) => a.area)
  const nombreArea = (c) => (c === AREA_TERCEROS ? 'Terceros (servicio externo)' : base.areas.find((a) => a.codigo === c)?.nombre || c)
  return (
    <div className="cot-item">
      <div className="cot-item-cab">
        <b className="cot-n">{n}</b>
        <input className="cot-nombre" value={it.nombre} onChange={(e) => set('nombre', e.target.value)} placeholder="Nombre del ítem" />
        <label className="pequeño">Cantidad <input type="number" min={0} step="any" value={it.cantidad} onChange={(e) => set('cantidad', e.target.value)} style={{ width: 80 }} /></label>
        <span className="cot-item-precio">{pesos(calc?.unitario)} c/u · <b>{pesos(calc?.total)}</b></span>
        <span className="cot-item-btns">
          <button type="button" className="btn-mini" title="Subir" onClick={() => onMover(-1)}>↑</button>
          <button type="button" className="btn-mini" title="Bajar" onClick={() => onMover(1)}>↓</button>
          <button type="button" className="btn-link" onClick={onDuplicar}>Duplicar</button>
          <button type="button" className="btn-link" onClick={onQuitar}>Quitar</button>
        </span>
      </div>
      <textarea rows={2} className="cot-desc" value={it.descripcion || ''} onChange={(e) => set('descripcion', e.target.value)} placeholder="Descripción para el cliente (medidas, materiales, acabados…)" />
      {/* Áreas del ítem: un botón por área; se ve una a la vez */}
      <div className="cot-areas-tabs">
        {it.areas.map((a, i) => (
          // span y no button: así también se puede cambiar de área en las cotizaciones de solo consulta
          <span role="button" tabIndex={0} key={a.area} className={'cot-area-tab' + (i === ver ? ' sel' : '') + (calc?.partes[i]?.faltan.length ? ' falta' : '')}
            onClick={() => setVer(i)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setVer(i))}>
            {nombreArea(a.area)} <span>{pesos(calc?.partes[i]?.venta)}</span>
          </span>
        ))}
        <span className="cot-agregar-area">
          <select value="" onChange={(e) => { if (!e.target.value) return; set('areas', [...it.areas, { area: e.target.value, horas: '', materiales: [], terceros: [] }]); setVer(it.areas.length) }}>
            <option value="">+ Agregar área…</option>
            {areas.filter((a) => !usadas.includes(a.codigo)).map((a) => <option key={a.codigo} value={a.codigo}>{nombreArea(a.codigo)}</option>)}
          </select>
        </span>
      </div>
      {it.areas.length === 0 && <p className="tenue pequeño">Este ítem aún no tiene áreas: agrégalas con "+ Agregar área…".</p>}
      {it.areas[ver] && (
        <Area key={it.areas[ver].area} a={it.areas[ver]} titulo={nombreArea(it.areas[ver].area)} parte={calc?.partes[ver]} base={base} factores={factores}
          onChange={(v) => setArea(ver, v)} onQuitar={() => { set('areas', it.areas.filter((_, j) => j !== ver)); setVer(Math.max(0, ver - 1)) }} />
      )}
    </div>
  )
}

function Area({ a, titulo, parte, base, factores, onChange, onQuitar }) {
  const ter = a.area === AREA_TERCEROS
  const set = (k, v) => onChange({ ...a, [k]: v })
  const f = a.factores || factores?.areas?.[a.area] || {}
  return (
    <div className="cot-area">
      <div className="cot-area-cab">
        <b>{titulo}</b>
        {!ter && <label className="pequeño">Horas por unidad <input type="number" min={0} step="any" value={a.horas} onChange={(e) => set('horas', e.target.value)} style={{ width: 70 }} /></label>}
        {parte && <span className="tenue pequeño">
          {!ter && <>MO {pesos(parte.manoObra)} · </>}{ter ? 'Servicios' : 'Material'} {pesos(ter ? parte.terceros : parte.material)} · costo {pesos(parte.costo)} · <b>venta {pesos(parte.venta)}</b>
        </span>}
        {parte?.faltan.length > 0 && <Badge tone="bad">Faltan factores: {parte.faltan.join(', ')}</Badge>}
        <button type="button" className="btn-link pequeño" onClick={onQuitar}>Quitar área</button>
      </div>
      {!ter && <Materiales mats={a.materiales || []} base={base} onChange={(v) => set('materiales', v)} />}
      {ter && <Terceros lista={a.terceros || []} base={base} onChange={(v) => set('terceros', v)} />}
      {!ter && f.valor_hora != null && <p className="tenue pequeño" style={{ margin: '2px 0 0' }}>Factores: hora {pesos(f.valor_hora)} · CIF {f.factor_indirecto} % · desperdicio {f.desperdicio} % · rentabilidad {f.rentabilidad} %</p>}
    </div>
  )
}

function Materiales({ mats, base, onChange }) {
  const [t, setT] = useState('')
  const uni = Object.fromEntries(base.unidades.map((u) => [u.codigo, u.nombre]))
  const pal = sinTildes(t).split(/\s+/).filter(Boolean)
  const lista = pal.length ? base.materiales.filter((m) => m.activo && !mats.some((x) => x.material_id === m.id) && pal.every((p) => sinTildes(`${m.codigo} ${m.nombre}`).includes(p))).slice(0, 10) : []
  const agregar = (m) => { onChange([...mats, { material_id: m.id, codigo: m.codigo, nombre: m.nombre, unidad: m.unidad, cantidad: '', precio: m.precio_ultimo ?? '' }]); setT('') }
  const setM = (i, k, v) => onChange(mats.map((m, j) => (j === i ? { ...m, [k]: v } : m)))
  return (
    <div>
      {mats.length > 0 && (
        <table className="tabla tabla-compacta cot-mats">
          <thead><tr><th>Material</th><th>Unidad</th><th className="num">Cantidad</th><th className="num">Precio sin IVA</th><th className="num">Subtotal</th><th></th></tr></thead>
          <tbody>{mats.map((m, i) => (
            <tr key={m.material_id || i}>
              <td><span className="tenue pequeño">{m.codigo}</span> {m.nombre}</td><td className="pequeño">{uni[m.unidad] || m.unidad}</td>
              <td className="num"><input type="number" min={0} step="any" value={m.cantidad} onChange={(e) => setM(i, 'cantidad', e.target.value)} style={{ width: 80 }} /></td>
              <td className="num"><input type="number" min={0} step="any" value={m.precio} onChange={(e) => setM(i, 'precio', e.target.value)} style={{ width: 110 }} /></td>
              <td className="num">{pesos((Number(m.cantidad) || 0) * (Number(m.precio) || 0))}</td>
              <td><button type="button" className="btn-link" onClick={() => onChange(mats.filter((_, j) => j !== i))}>Quitar</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <input className="cot-buscar-mat" value={t} onChange={(e) => setT(e.target.value)} placeholder="+ Material: escribe código o nombre…"
        onKeyDown={(e) => { if (e.key === 'Enter' && lista[0]) { e.preventDefault(); agregar(lista[0]) } }} />
      {lista.length > 0 && <ul className="lista-simple">{lista.map((m) => (
        <li key={m.id}><button type="button" className="btn-link" onClick={() => agregar(m)}>{m.codigo} · {m.nombre}</button> <span className="tenue pequeño">{pesos(m.precio_ultimo)}{m.fecha_precio ? ' · ' + fechaTxt(m.fecha_precio) : ''}</span></li>
      ))}</ul>}
    </div>
  )
}

function Terceros({ lista, base, onChange }) {
  const provs = base.terceros.filter((t) => t.es_proveedor && t.activo)
  const setT = (i, k, v) => onChange(lista.map((x, j) => (j === i ? { ...x, [k]: v } : x)))
  return (
    <div>
      {lista.length > 0 && (
        <table className="tabla tabla-compacta">
          <thead><tr><th>Servicio</th><th>Proveedor</th><th className="num">Cantidad</th><th className="num">Valor unit. sin IVA</th><th className="num">Subtotal</th><th></th></tr></thead>
          <tbody>{lista.map((x, i) => (
            <tr key={i}>
              <td><input value={x.descripcion || ''} onChange={(e) => setT(i, 'descripcion', e.target.value)} placeholder="Ej.: corte láser, impresión…" style={{ width: '100%' }} /></td>
              <td><input list="cot-provs" value={x.proveedor || ''} onChange={(e) => { const p = provs.find((t) => t.nombre === e.target.value); onChange(lista.map((y, j) => (j === i ? { ...y, proveedor: e.target.value, tercero_id: p?.id || null } : y))) }} placeholder="Opcional" /></td>
              <td className="num"><input type="number" min={0} step="any" value={x.cantidad ?? ''} onChange={(e) => setT(i, 'cantidad', e.target.value)} style={{ width: 80 }} /></td>
              <td className="num"><input type="number" min={0} step="any" value={x.valor ?? ''} onChange={(e) => setT(i, 'valor', e.target.value)} style={{ width: 120 }} /></td>
              <td className="num">{pesos((Number(x.cantidad) || 0) * (Number(x.valor) || 0))}</td>
              <td><button type="button" className="btn-link" onClick={() => onChange(lista.filter((_, j) => j !== i))}>Quitar</button></td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <datalist id="cot-provs">{provs.map((t) => <option key={t.id} value={t.nombre} />)}</datalist>
      <button type="button" className="btn btn-sec btn-sm" onClick={() => onChange([...lista, { descripcion: '', proveedor: '', tercero_id: null, cantidad: 1, valor: '' }])}>+ Servicio de tercero</button>
    </div>
  )
}

// ---------- Instalación ----------
function Instalacion({ inst, calc, base, factores, onChange }) {
  const v = inst || { incluir: false, lineas: [], materiales: [], dotacion: 0, tercero: 0, alquiler: 0, intervenciones: 0 }
  const set = (k, x) => onChange({ ...v, [k]: x })
  const setL = (i, k, x) => set('lineas', v.lineas.map((l, j) => (j === i ? { ...l, [k]: x } : l)))
  const f = factores?.areas?.[AREA_INSTALACION] || {}
  if (v.fijo != null) return (
    <div className="cot-item cot-inst">
      <div className="cot-item-cab"><b>Instalación</b><span className="cot-item-precio"><b>venta {pesos(v.fijo)}</b></span></div>
      <p className="tenue pequeño">En el programa anterior la instalación se cotizaba como un valor fijo, sin detalle de horarios ni materiales.</p>
    </div>
  )
  return (
    <div className="cot-item cot-inst">
      <div className="cot-item-cab">
        <label className="check"><input type="checkbox" checked={!!v.incluir} onChange={(e) => onChange({ ...v, incluir: e.target.checked, lineas: v.lineas.length ? v.lineas : [{ tipo: 'ordinaria', instaladores: 2, horas: '' }] })} /> <b>Instalación</b></label>
        {calc && <span className="cot-item-precio">costo {pesos(calc.costo)} · <b>venta {pesos(calc.venta)}</b></span>}
        {calc?.faltan.length > 0 && <Badge tone="bad">Faltan factores de Instalación: {calc.faltan.join(', ')}</Badge>}
      </div>
      {v.incluir && <>
        <table className="tabla tabla-compacta">
          <thead><tr><th>Tipo de horario</th><th className="num">Instaladores</th><th className="num">Horas</th><th className="num">Recargo</th><th className="num">Mano de obra</th><th></th></tr></thead>
          <tbody>{v.lineas.map((l, i) => (
            <tr key={i}>
              <td><select value={l.tipo} onChange={(e) => setL(i, 'tipo', e.target.value)}>{TIPOS_RECARGO.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></td>
              <td className="num"><input type="number" min={0} step="1" value={l.instaladores} onChange={(e) => setL(i, 'instaladores', e.target.value)} style={{ width: 70 }} /></td>
              <td className="num"><input type="number" min={0} step="any" value={l.horas} onChange={(e) => setL(i, 'horas', e.target.value)} style={{ width: 70 }} /></td>
              <td className="num">{calc?.lineas[i] ? '×' + cant(calc.lineas[i].recargo) : ''}</td>
              <td className="num">{pesos(calc?.lineas[i]?.manoObra)}</td>
              <td><button type="button" className="btn-link" onClick={() => set('lineas', v.lineas.filter((_, j) => j !== i))}>Quitar</button></td>
            </tr>
          ))}</tbody>
        </table>
        <button type="button" className="btn btn-sec btn-sm" onClick={() => set('lineas', [...v.lineas, { tipo: 'HED', instaladores: 2, horas: '' }])}>+ Horario</button>
        <h4 style={{ margin: '10px 0 4px' }}>Materiales de instalación</h4>
        <Materiales mats={v.materiales || []} base={base} onChange={(x) => set('materiales', x)} />
        <div className="form"><div className="fila-form">
          <label>Dotación<input type="number" min={0} step="any" value={v.dotacion ?? ''} onChange={(e) => set('dotacion', e.target.value)} style={{ width: 120 }} /></label>
          <label>Tercero<input type="number" min={0} step="any" value={v.tercero ?? ''} onChange={(e) => set('tercero', e.target.value)} style={{ width: 120 }} /></label>
          <label>Alquiler de equipo<input type="number" min={0} step="any" value={v.alquiler ?? ''} onChange={(e) => set('alquiler', e.target.value)} style={{ width: 120 }} /></label>
          <label title={`Cada intervención adicional suma ${factores?.pct_intervencion ?? 15} % al valor de la instalación`}>Intervenciones adicionales<input type="number" min={0} step="1" value={v.intervenciones ?? 0} onChange={(e) => set('intervenciones', e.target.value)} style={{ width: 70 }} /></label>
        </div></div>
        {f.valor_hora != null && <p className="tenue pequeño">Hora de Instalación {pesos(f.valor_hora)} · CIF {f.factor_indirecto} % · desperdicio {f.desperdicio} % · rentabilidad {f.rentabilidad} % · +{factores?.pct_intervencion ?? 15} % por intervención adicional</p>}
      </>}
    </div>
  )
}

// ---------- Totales ----------
function Totales({ calc, factores }) {
  const faltan = Object.entries(calc.faltan)
  return (
    <div className="cot-totales">
      {faltan.length > 0 && <Aviso>No se puede calcular el total: faltan factores en Configuración → Inventario y cotización → Factores para cotizar ({faltan.map(([a, f]) => `${a}: ${f.join(', ')}`).join(' · ')}). Después de llenarlos usa "Actualizar factores".</Aviso>}
      <table className="tabla tabla-compacta" style={{ maxWidth: 460, marginLeft: 'auto' }}>
        <tbody>
          <tr><td>Ítems</td><td className="num">{pesos(calc.totalItems)}</td></tr>
          {calc.instalacion && <tr><td>Instalación</td><td className="num">{pesos(calc.instalacion.venta)}</td></tr>}
          {calc.transporte > 0 && <tr><td>Transporte</td><td className="num">{pesos(calc.transporte)}</td></tr>}
          {calc.diseno > 0 && <tr><td>Diseño</td><td className="num">{pesos(calc.diseno)}</td></tr>}
          <tr><td><b>Subtotal</b></td><td className="num"><b>{pesos(calc.subtotal)}</b></td></tr>
          <tr><td>IVA {calc.ivaPct} %</td><td className="num">{pesos(calc.iva)}</td></tr>
          <tr className="cot-total"><td><b>Total</b></td><td className="num"><b>{pesos(calc.total)}</b></td></tr>
          <tr><td className="tenue pequeño" title={factores?.tomados ? `Factores tomados el ${new Date(factores.tomados).toLocaleDateString('es-CO')}` : ''}>Costo · margen</td><td className="num tenue pequeño">{pesos(calc.costo)} · {pesos(calc.margen)}{calc.subtotal - calc.transporte - calc.diseno > 0 ? ` (${Math.round(calc.margen / (calc.subtotal - calc.transporte - calc.diseno) * 100)} %)` : ''}</td></tr>
        </tbody>
      </table>

    </div>
  )
}

// ---------- Historial ----------
// ----- Paso de cotización aprobada a OP (etapa 5): número consecutivo, ítems, horas presupuestadas y materiales autorizados -----
function PasarAOP({ cot, calc, base, onClose }) {
  const [fecha, setFecha] = useState('')
  const [ot, setOt] = useState('')
  const [ots, setOts] = useState([])
  const [buscaOt, setBuscaOt] = useState('')
  const [num, setNum] = useState(null)
  const [error, setError] = useState('')
  const [enviando, setEnviando] = useState(false)
  useEffect(() => {
    q(sb.rpc('siguiente_numero_op')).then(setNum).catch(() => {})
    // OT de Diseño que aún no tienen OP con número
    Promise.all([q(sb.from('diseno_ot').select('numero, cliente, proyecto, estado').order('numero', { ascending: false })), q(sb.from('ordenes').select('diseno_ot, numero_provisional').not('diseno_ot', 'is', null))])
      .then(([o, ords]) => { const usadas = new Set(ords.filter((x) => !x.numero_provisional).map((x) => x.diseno_ot)); setOts(o.filter((x) => !usadas.has(x.numero) && !['Finalizado', 'Cerrada', 'Anulada', 'Cancelada'].includes(x.estado))) }).catch(() => {})
  }, [])
  const nombreArea = (c) => base.areas.find((a) => a.codigo === c)?.nombre || c
  const nMat = cot.items.reduce((s, it) => s + it.areas.reduce((t, a) => t + (a.materiales || []).length, 0), 0) + (cot.instalacion?.incluir ? (cot.instalacion.materiales || []).length : 0)
  const pasar = async (e) => {
    e.preventDefault(); setError('')
    if (!fecha) return setError('Escribe la fecha de compromiso.')
    setEnviando(true)
    try {
      const id = await q(sb.rpc('pasar_cotizacion_a_op', { p_cot: cot.id, p_fecha_compromiso: fecha, p_ot: ot || null }))
      window.location.hash = '/op/' + id
    } catch (err) { setError(err.message); setEnviando(false) }
  }
  return (
    <Modal titulo={`Pasar la cotización ${numTxt(cot)} a OP`} onClose={onClose} ancho={620}>
      <form className="form" onSubmit={pasar}>
        <p style={{ marginTop: 0 }}>Se crea la <b>OP N.º {num ?? '…'}</b> (consecutivo del sistema) para <b>{base.terceros.find((t) => t.id === cot.tercero_id)?.nombre || 'el cliente'}</b> · {cot.nombre}.</p>
        <div className="fila2">
          <label>Fecha de compromiso *<input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} required /></label>
          <label>OT de Diseño (opcional)
            {ot ? <span className="cot-cliente"><b>{ot}</b> <span className="tenue pequeño">{(() => { const o = ots.find((x) => x.numero === ot); return o ? `${o.cliente} – ${o.proyecto}` : '' })()}</span> <button type="button" className="btn-link" onClick={() => { setOt(''); setBuscaOt('') }}>Quitar</button></span>
              : <input value={buscaOt} onChange={(e) => setBuscaOt(e.target.value)} placeholder="Escribe número, cliente o proyecto…" />}
          </label>
        </div>
        {!ot && buscaOt.trim() && (() => {
          const pal = sinTildes(buscaOt).split(/\s+/).filter(Boolean)
          const lista = ots.filter((o) => pal.every((p) => sinTildes(`${o.numero} ${o.cliente} ${o.proyecto}`).includes(p))).slice(0, 8)
          return <ul className="lista-simple cot-sugerencias">{lista.length ? lista.map((o) => <li key={o.numero}><button type="button" className="btn-link" onClick={() => setOt(o.numero)}><b>{o.numero}</b> · {o.cliente} – {o.proyecto}</button> <span className="tenue pequeño">{o.estado}</span></li>) : <li className="tenue">Ninguna OT abierta coincide.</li>}</ul>
        })()}
        <p className="tenue pequeño">{ot ? 'La OP queda unida a la OT y nace «En diseño»: el diseñador hace la documentación técnica y el Administrador la libera a planta.' : 'Sin OT, la OP queda en borrador para que el planeador le agregue los productos y las rutas.'}</p>
        <table className="tabla tabla-compacta">
          <thead><tr><th>Pasa a la OP</th><th className="num"></th></tr></thead>
          <tbody>
            <tr><td>Ítems (descripción y cantidad)</td><td className="num">{cot.items.length}</td></tr>
            {Object.entries(calc.horasArea).map(([a, h]) => <tr key={a}><td>Horas presupuestadas · {nombreArea(a)}</td><td className="num">{String(h).replace('.', ',')} h</td></tr>)}
            <tr><td>Materiales autorizados (líneas)</td><td className="num">{nMat}</td></tr>
          </tbody>
        </table>
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn btn-ok" disabled={enviando}>{enviando ? 'Creando la OP…' : `Crear OP ${num ?? ''}`}</button></div>
      </form>
    </Modal>
  )
}

function Historial({ cot, onClose }) {
  const [h, setH] = useState(null)
  const [nombres, setNombres] = useState({})
  const [error, setError] = useState('')
  useEffect(() => {
    Promise.all([
      q(sb.from('cot_historial').select('id, fecha, usuario, datos').eq('cotizacion_id', cot.id).order('fecha', { ascending: false }).limit(200)),
      q(sb.from('perfiles').select('user_id, nombre')),
    ]).then(([x, p]) => { setH(x); setNombres(Object.fromEntries(p.map((y) => [y.user_id, y.nombre]))) }).catch((e) => setError(e.message))
  }, [cot.id])
  return (
    <Modal titulo={`Historial de la cotización ${numTxt(cot)}`} onClose={onClose} ancho={760}>
      <Aviso>{error}</Aviso>
      {!h ? !error && <Cargando /> : h.length === 0 ? <p className="tenue">Aún no hay cambios guardados.</p> : (
        <table className="tabla tabla-compacta">
          <thead><tr><th>Cambiado</th><th>Por</th><th>Así estaba</th><th className="num">Total</th><th className="num">Ítems</th></tr></thead>
          <tbody>{h.map((x) => (
            <tr key={x.id}><td className="pequeño">{new Date(x.fecha).toLocaleString('es-CO')}</td><td className="pequeño">{nombres[x.usuario] || ''}</td>
              <td><Badge tone={ESTADOS_COT[x.datos.estado]?.[1]}>{ESTADOS_COT[x.datos.estado]?.[0]}</Badge> <span className="pequeño">{x.datos.nombre}</span></td>
              <td className="num">{pesos(x.datos.total)}</td><td className="num">{(x.datos.items || []).length}</td></tr>
          ))}</tbody>
        </table>
      )}
      <p className="tenue pequeño">Cada vez que se guarda queda registrado cómo estaba antes.</p>
    </Modal>
  )
}

// parte pública para pruebas
export { calcularParte }

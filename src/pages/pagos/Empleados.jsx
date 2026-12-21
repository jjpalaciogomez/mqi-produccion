import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Modal } from '../../ui.jsx'
import * as M from '../../nomina/motor.js'
import { pesos, siguienteId, fechaCorta, hoyCO } from '../../nomina/datos.js'
import { descargarTabla } from '../../nomina/xlsx.js'
import { useOrden } from '../../nomina/orden.jsx'

const CAMPOS = [
  ['nombre', 'Nombre completo'], ['cedula', 'Cédula'], ['tipo_doc_banco', 'Tipo de documento', ['Cédula', 'Cédula de extranjería', 'NIT', 'Pasaporte', 'Otro']],
  ['cargo', 'Cargo'], ['area', 'Área', 'areas'], ['tipo_contrato', 'Tipo de contrato', ['Término indefinido', 'Término fijo', 'Obra o labor', 'Aprendizaje', 'Prestación de servicios']],
  ['fecha_ingreso', 'Fecha de ingreso', 'date'], ['salario', 'Salario mensual', 'number'], ['aux_transporte', '¿Auxilio de transporte?', 'bool'],
  ['aux_conectividad', '¿Auxilio de conectividad?', 'bool'], ['liquida_extras', '¿Liquida horas extra?', 'bool'], ['empresa', 'Empresa / entidad', 'empresas'],
  ['banco', 'Banco', 'bancos'], ['cuenta', 'No. de cuenta'], ['eps', 'EPS', 'eps'], ['pension', 'Fondo de pensión', 'pension'], ['arl', 'ARL', 'arl'],
  ['nivel_riesgo', 'Nivel de riesgo ARL', ['I', 'II', 'III', 'IV', 'V']], ['caja_compensacion', 'Caja de compensación', 'caja'],
  ['fecha_cumpleanos', 'Fecha de cumpleaños', 'date'], ['correo_personal', 'Correo personal'], ['telefono', 'Teléfono'], ['direccion', 'Dirección de residencia'],
  ['contacto_emergencia', 'Contacto de emergencia (nombre y teléfono)'], ['documento_conciliacion', 'Documento para conciliaciones (si difiere)'],
]

const OBLIG = ['cedula', 'nombre', 'salario', 'area', 'eps', 'pension', 'arl', 'caja_compensacion']
const ROL_DIS = { disenador: 'Diseñador', comercial: 'Comercial' }
const ROL_PLANTA = { operario: 'Operario', direccion: 'Dirección', consulta: 'Sin tablet', admin: 'Administrador' }
const MAY = (s) => String(s || '').trim().toUpperCase()
const nombreCorto = (e) => MAY(e.nombre_corto || e.nombre)

// Personas de planta y diseño (se crean solas desde el empleado), PIN de tablet y tarifas de diseño
function usePersonal(gestor) {
  const [p, setP] = useState({ personas: [], areas: [], tarifas: {} })
  const cargar = useCallback(async () => {
    try {
      const [personas, areas, tarifas] = await Promise.all([
        q(sb.from('v_personas').select('*').order('nombre')),
        q(sb.from('areas').select('codigo').order('codigo')),
        gestor ? q(sb.from('diseno_tarifas').select('*')) : Promise.resolve([]),
      ])
      setP({ personas, areas: areas.map((a) => a.codigo), tarifas: Object.fromEntries(tarifas.map((t) => [MAY(t.disenador), Number(t.valor_hora)])) })
    } catch { /* sin acceso: se muestra sin esos datos */ }
  }, [gestor])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['personas', 'diseno_tarifas'])
  return { ...p, recargar: cargar }
}
async function guardarTarifa(nombre, valor) {
  if (valor === undefined) return
  if (valor === '' || valor === null) await q(sb.from('diseno_tarifas').delete().eq('disenador', MAY(nombre)))
  else await q(sb.from('diseno_tarifas').upsert({ disenador: MAY(nombre), valor_hora: Number(valor) || 0 }))
}

export default function Empleados({ config, empleados, recargarBase, gestor }) {
  const caus = config.causaciones || {}
  const [busca, setBusca] = useState('')
  const [verRetirados, setVerRetirados] = useState(false)
  const [editando, setEditando] = useState(null)
  const [retirar, setRetirar] = useState(null)
  const per = usePersonal(gestor)
  const perPorId = useMemo(() => Object.fromEntries(per.personas.map((p) => [p.id, p])), [per.personas])
  const { ordenar, th } = useOrden()
  const [error, setError] = useState(''), [ok, setOk] = useState('')

  const opciones = useMemo(() => {
    const de = (campo, base) => [...new Set([...(base || []), ...empleados.map((e) => e[campo]).filter(Boolean)])]
    return {
      areas: (caus.areas || []).map((a) => a.Area),  // solo las áreas de Configuración → Causaciones (si no, la causación falla) bancos: M.BANCOS_ACH.map((b) => b.nombre), empresas: de('empresa', ['MQI', ...(caus.temporales || []).map((t) => t.Nombre)]),
      eps: de('eps', (caus.entidadesEPS || []).map((x) => x.Nombre)), pension: de('pension', [...(caus.entidadesPension || []).map((x) => x.Nombre), 'Jubilado']),
      arl: de('arl', (caus.entidadesARL || []).map((x) => x.Nombre)), caja: de('caja_compensacion', (caus.entidadesCaja || []).map((x) => x.Nombre)),
    }
  }, [empleados, caus])

  const lista0 = empleados.filter((e) => (verRetirados ? e.estado === 'Inactivo' : e.estado !== 'Inactivo'))
    .filter((e) => !busca || `${e.nombre} ${e.cedula} ${e.area} ${e.cargo} ${e.id}`.toLowerCase().includes(busca.toLowerCase()))
  const lista = ordenar(lista0, (e, k) => (k === 'salario' ? Number(e.salario) : k === 'planta' ? (e.area_planta || '') + (e.rol_diseno || '') : typeof e[k] === 'boolean' ? (e[k] ? 'Sí' : 'No') : e[k]))

  const guardar = async (d) => {
    setError(''); setOk('')
    try {
      // Mismos obligatorios de la hoja
      const falta = [['cedula', 'Cédula'], ['nombre', 'Nombre'], ['salario', 'Salario'], ['area', 'Área'], ['eps', 'EPS'], ['pension', 'Fondo de pensión'], ['arl', 'ARL'], ['caja_compensacion', 'Caja de Compensación']]
        .filter(([k]) => !String(d[k] ?? '').trim() || (k === 'salario' && !(Number(d.salario) > 0))).map(([, t]) => t)
      if (falta.length) throw new Error('Faltan datos obligatorios: ' + falta.join(', ') + '.')
      const fila = { ...d, nombre: d.nombre.trim(), salario: Number(d.salario) || 0, actualizado: new Date().toISOString(),
        nombre_corto: (d.nombre_corto || '').trim().toUpperCase() || null, area_planta: d.area_planta || null, rol_diseno: d.rol_diseno || null }
      ;['fecha_ingreso', 'fecha_cumpleanos', 'fecha_retiro'].forEach((k) => { if (!fila[k]) fila[k] = null })
      if (fila.rol_diseno && !fila.nombre_corto) throw new Error('Escribe el nombre corto: es como aparece en las OT de Diseño (ej. JULIAN VILLA).')
      const nombresUsados = per.personas.filter((p) => p.id !== d.persona_id).map((p) => MAY(p.nombre))
      if ((fila.area_planta || fila.rol_diseno) && nombresUsados.includes(nombreCorto(fila))) throw new Error(`Ya hay otra persona llamada "${nombreCorto(fila)}" en planta o Diseño. Usa un nombre corto distinto.`)
      const tarifa = d._tarifa
      delete fila._nuevo; delete fila._tarifa
      if (d._nuevo) {
        fila.id = siguienteId(empleados.map((e) => e.id), 'E', 3); fila.estado = 'Activo'
        await q(sb.from('empleados').insert(fila))
      } else {
        await q(sb.from('empleados').update(fila).eq('id', d.id))
      }
      if (gestor && fila.rol_diseno === 'disenador') await guardarTarifa(nombreCorto(fila), tarifa)
      setOk(`Empleado ${d._nuevo ? 'creado' : 'actualizado'}: ${fila.nombre}.`); setEditando(null); recargarBase(); per.recargar()
    } catch (e) { setError(e.message) }
  }
  const cambiarEstado = async (e, estado, fecha) => {
    try {
      await q(sb.from('empleados').update({ estado, fecha_retiro: estado === 'Inactivo' ? fecha || hoyCO() : null, actualizado: new Date().toISOString() }).eq('id', e.id))
      setRetirar(null); recargarBase(); per.recargar()
    } catch (err) { setError(err.message) }
  }
  const exportar = () => descargarTabla(verRetirados ? 'Empleados_retirados.xlsx' : 'Empleados.xlsx', ['ID', ...CAMPOS.map(([, t]) => t), 'Estado', 'Fecha de retiro'],
    lista.map((e) => [e.id, ...CAMPOS.map(([k, , t]) => (t === 'bool' ? (e[k] ? 'Sí' : 'No') : k === 'salario' ? Number(e[k]) : e[k] ?? '')), e.estado, e.fecha_retiro || '']))
  const reiniciarPin = async (p) => {
    if (!window.confirm(`¿Reiniciar el PIN de ${p.nombre}? La próxima vez que registre en la tablet creará uno nuevo.`)) return
    setError(''); setOk('')
    try { await q(sb.from('personas').update({ pin_hash: null, intentos_fallidos: 0 }).eq('id', p.id)); setOk(`PIN de ${p.nombre} reiniciado.`); per.recargar() } catch (e) { setError(e.message) }
  }

  return (
    <div>
      <div className="barra-horas">
        <input placeholder="Buscar nombre, cédula, área…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        {gestor && <div className="segmentado" title="Los empleados retirados solo los ve Gerencia/Administrador"><button className={!verRetirados ? 'sel' : ''} onClick={() => setVerRetirados(false)}>Activos ({empleados.filter((e) => e.estado !== 'Inactivo').length})</button>
          <button className={verRetirados ? 'sel' : ''} onClick={() => setVerRetirados(true)}>Retirados ({empleados.filter((e) => e.estado === 'Inactivo').length})</button></div>}
        <button className="btn btn-sec btn-sm" onClick={exportar}>Exportar Excel</button>
        <button className="btn btn-sm" onClick={() => { setError(''); setEditando({ _nuevo: true, aux_transporte: true, liquida_extras: true, tipo_doc_banco: 'Cédula', empresa: 'MQI', tipo_contrato: 'Término indefinido' }) }}>+ Nuevo empleado</button>
      </div>
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
      <div className="tabla-cont"><table className="tabla tabla-pagos tabla-click">
        <thead><tr>{th('id', 'ID')}{th('nombre', 'Nombre')}{th('cedula', 'Cédula')}{th('cargo', 'Cargo')}{th('area', 'Área')}{th('tipo_contrato', 'Contrato')}{th('fecha_ingreso', 'Ingreso')}{th('salario', 'Salario', { className: 'num' })}{th('aux_transporte', 'Aux. transp.')}{th('liquida_extras', 'Extras')}{th('planta', 'Planta / Diseño')}{verRetirados && th('fecha_retiro', 'Retiro')}<th></th></tr></thead>
        <tbody>{lista.map((e) => {
          const sug = Number(e.salario) <= config.cfg.smlv * config.cfg.topeAuxTransporteSMLV
          return (
            <tr key={e.id} onClick={() => { setError(''); setEditando({ ...e }) }}>
              <td className="tenue">{e.id}</td><td><b>{e.nombre}</b></td><td>{e.cedula}</td><td>{e.cargo}</td><td>{e.area}</td><td className="tenue">{e.tipo_contrato}</td>
              <td>{fechaCorta(e.fecha_ingreso)}</td><td className="num">{pesos(e.salario)}</td>
              <td>{e.aux_transporte ? 'Sí' : 'No'}{e.aux_transporte !== sug && e.tipo_contrato !== 'Prestación de servicios' && <span className="tenue" title="Sugerido según el tope de 2 SMLV"> (sugerido: {sug ? 'Sí' : 'No'})</span>}</td>
              <td>{e.liquida_extras ? 'Sí' : 'No'}</td>
              <td className="pequeño">{e.area_planta && <div>🏭 {e.area_planta}{perPorId[e.persona_id] && !perPorId[e.persona_id].tiene_pin ? <span className="tenue"> · sin PIN</span> : ''}</div>}
                {e.rol_diseno && <div>✏️ {ROL_DIS[e.rol_diseno]}{e.nombre_corto ? <span className="tenue"> · {e.nombre_corto}</span> : ''}</div>}</td>
              {verRetirados && <td>{fechaCorta(e.fecha_retiro)}</td>}
              <td onClick={(ev) => ev.stopPropagation()}>{e.estado === 'Inactivo'
                ? (gestor && <button className="btn-link" onClick={() => cambiarEstado(e, 'Activo')}>Reactivar</button>)
                : <button className="btn-link peligro" onClick={() => setRetirar({ e, fecha: '' })}>Desactivar</button>}</td>
            </tr>
          )
        })}</tbody>
      </table></div>
      {gestor && !verRetirados && <SinNomina per={per} enlazadas={new Set(empleados.map((e) => e.persona_id).filter(Boolean))} setError={setError} setOk={setOk} reiniciarPin={reiniciarPin} />}
      {editando && <FormEmpleado error={error} d={editando} opciones={opciones} per={per} persona={perPorId[editando.persona_id]} gestor={gestor} cfg={config.cfg} onGuardar={guardar} onReiniciarPin={reiniciarPin} onClose={() => setEditando(null)} />}
      {retirar && (
        <Modal titulo={`Desactivar a ${retirar.e.nombre}`} onClose={() => setRetirar(null)}>
          <label>Fecha de retiro (último día trabajado) — déjala vacía si es hoy<input type="date" value={retirar.fecha} onChange={(ev) => setRetirar({ ...retirar, fecha: ev.target.value })} /></label>
          <p className="tenue">Sale de inmediato de este listado{gestor ? ' y pasa a "Retirados"' : ' (los retirados solo los ve Gerencia)'}. Seguirá apareciendo en la nómina de la quincena de su retiro, con los días hasta esa fecha.</p>
          <div className="acciones"><button className="btn btn-sec" onClick={() => setRetirar(null)}>Cancelar</button><button className="btn btn-paro" onClick={() => cambiarEstado(retirar.e, 'Inactivo', retirar.fecha)}>Desactivar</button></div>
        </Modal>
      )}
    </div>
  )
}

function FormEmpleado({ error, d: inicial, opciones, per, persona, gestor, cfg, onGuardar, onReiniciarPin, onClose }) {
  const [d, setD] = useState(() => ({ ...inicial, _tarifa: per.tarifas[nombreCorto(inicial)] ?? '' }))
  return (
    <Modal titulo={d._nuevo ? 'Nuevo empleado' : `${d.id} · ${d.nombre}`} onClose={onClose} ancho={900}>
      <form onSubmit={(e) => { e.preventDefault(); onGuardar(d) }}>
        <div className="fila3">
          {CAMPOS.map(([k, t, tipo]) => {
            const lista = Array.isArray(tipo) ? tipo : opciones[tipo]
            return (
              <label key={k}>{t}{OBLIG.includes(k) && <span className="mal-txt"> *</span>}
                {tipo === 'bool' ? <select value={d[k] ? 'Sí' : 'No'} onChange={(e) => setD({ ...d, [k]: e.target.value === 'Sí' })}><option>Sí</option><option>No</option></select>
                  : k === 'area' ? <select value={d[k] ?? ''} onChange={(e) => setD({ ...d, [k]: e.target.value })}>
                    <option value="">—</option>{lista.map((o) => <option key={o}>{o}</option>)}
                    {d[k] && !lista.includes(d[k]) && <option value={d[k]}>{d[k]} (no existe en causaciones: cámbiala)</option>}</select>
                  : lista ? <><input list={'l-' + k} value={d[k] ?? ''} onChange={(e) => setD({ ...d, [k]: e.target.value })} /><datalist id={'l-' + k}>{lista.map((o) => <option key={o} value={o} />)}</datalist></>
                    : <input type={tipo === 'date' ? 'date' : tipo === 'number' ? 'number' : 'text'} value={d[k] ?? ''} onChange={(e) => setD({ ...d, [k]: e.target.value })} />}
              </label>
            )
          })}
        </div>
        <h3 className="sub-form">Planta y Diseño</h3>
        <div className="fila3">
          <label>Nombre corto<input value={d.nombre_corto || ''} placeholder={d.nombre || ''} onChange={(e) => setD({ ...d, nombre_corto: e.target.value.toUpperCase() })} />
            <small className="tenue">Como aparece en la tablet y en las OT de Diseño</small></label>
          <label>Registra en la tablet de planta<select value={d.area_planta || ''} onChange={(e) => setD({ ...d, area_planta: e.target.value || null })}>
            <option value="">No</option>{per.areas.map((a) => <option key={a} value={a}>Sí · {a}</option>)}</select></label>
          <label>Diseño<select value={d.rol_diseno || ''} onChange={(e) => setD({ ...d, rol_diseno: e.target.value || null })}>
            <option value="">No participa</option><option value="disenador">Diseñador (se le asignan OT)</option><option value="comercial">Comercial (pide OT)</option></select></label>
          {gestor && d.rol_diseno === 'disenador' && <label>Valor hora en Diseño<input type="number" min="0" value={d._tarifa} onChange={(e) => setD({ ...d, _tarifa: e.target.value })} />
            <small className="tenue">Para el costo de las horas de diseño{Number(d.salario) > 0 ? ` · hora ordinaria de nómina: ${pesos(Number(d.salario) / cfg.divisorMensual)}` : ''}</small></label>}
        </div>
        {persona && d.area_planta && <p className="tenue pequeño">PIN de la tablet: {persona.tiene_pin ? 'creado' : 'pendiente (lo crea la primera vez que registre)'}
          {gestor && persona.tiene_pin && <> · <button type="button" className="btn-link" onClick={() => onReiniciarPin(persona)}>Reiniciar PIN</button></>}</p>}
        {Number(d.salario) > 0 && <p className="tenue">Valor hora ordinaria: {pesos(Number(d.salario) / cfg.divisorMensual)} · Auxilio de transporte sugerido: {Number(d.salario) <= cfg.smlv * cfg.topeAuxTransporteSMLV ? 'Sí' : 'No'} (tope {cfg.topeAuxTransporteSMLV} SMLV)</p>}
        <Aviso>{error}</Aviso>
        <div className="acciones"><button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button><button className="btn btn-ok">Guardar empleado</button></div>
      </form>
    </Modal>
  )
}

// ---------- Personas sin nómina (Gerencia, socios, personal ya retirado de Diseño) ----------
function SinNomina({ per, enlazadas, setError, setOk, reiniciarPin }) {
  const [edit, setEdit] = useState(null)
  const lista = per.personas.filter((p) => !enlazadas.has(p.id)).sort((a, b) => (b.activo - a.activo) || a.nombre.localeCompare(b.nombre, 'es'))
  const guardar = async (e) => {
    e.preventDefault(); setError(''); setOk('')
    try {
      const nombre = MAY(edit.nombre)
      if (!nombre) throw new Error('Escribe el nombre.')
      if (per.personas.some((p) => p.id !== edit.id && MAY(p.nombre) === nombre)) throw new Error(`Ya existe "${nombre}".`)
      const fila = { nombre, area: edit.area || null, rol_diseno: edit.rol_diseno || null, activo: !!edit.activo,
        rol: edit.rol === 'admin' || edit.rol === 'direccion' ? edit.rol : edit.area ? 'operario' : 'consulta' }
      if (edit.id) await q(sb.from('personas').update(fila).eq('id', edit.id)); else await q(sb.from('personas').insert(fila))
      if (fila.rol_diseno === 'disenador') await guardarTarifa(nombre, edit._tarifa)
      setOk(`${nombre} guardado.`); setEdit(null); per.recargar()
    } catch (err) { setError(err.message) }
  }
  return (
    <div style={{ marginTop: 22 }}>
      <div className="barra-horas"><h3 style={{ margin: 0 }}>Personas sin nómina</h3>
        <span className="tenue pequeño">Gerencia, socios o externos que registran en planta o participan en Diseño sin estar en la nómina.</span>
        <button className="btn btn-sec btn-sm empuja" onClick={() => setEdit({ nombre: '', area: '', rol_diseno: '', activo: true, rol: 'consulta', _tarifa: '' })}>+ Agregar persona</button></div>
      <div className="tabla-cont"><table className="tabla tabla-click" style={{ maxWidth: 820 }}>
        <thead><tr><th>Nombre</th><th>Permiso en planta</th><th>Tablet de planta</th><th>Diseño</th><th>Activo</th></tr></thead>
        <tbody>{lista.map((p) => (
          <tr key={p.id} className={p.activo ? '' : 'omitida'} onClick={() => setEdit({ ...p, area: p.area || '', rol_diseno: p.rol_diseno || '', _tarifa: per.tarifas[MAY(p.nombre)] ?? '' })}>
            <td><b>{p.nombre}</b></td><td>{ROL_PLANTA[p.rol] || p.rol}</td><td>{p.area || '—'}</td><td>{ROL_DIS[p.rol_diseno] || '—'}</td><td>{p.activo ? 'Sí' : 'No'}</td>
          </tr>))}</tbody>
      </table></div>
      {edit && <Modal titulo={edit.id ? edit.nombre : 'Nueva persona sin nómina'} onClose={() => setEdit(null)} ancho={640}>
        <form onSubmit={guardar}>
          <div className="fila3">
            <label>Nombre<input value={edit.nombre} onChange={(e) => setEdit({ ...edit, nombre: e.target.value.toUpperCase() })} required autoFocus /></label>
            <label>Registra en la tablet de planta<select value={edit.area} onChange={(e) => setEdit({ ...edit, area: e.target.value })}><option value="">No</option>{per.areas.map((a) => <option key={a} value={a}>Sí · {a}</option>)}</select></label>
            <label>Diseño<select value={edit.rol_diseno} onChange={(e) => setEdit({ ...edit, rol_diseno: e.target.value })}><option value="">No participa</option><option value="disenador">Diseñador</option><option value="comercial">Comercial</option></select></label>
            {edit.rol_diseno === 'disenador' && <label>Valor hora en Diseño<input type="number" min="0" value={edit._tarifa} onChange={(e) => setEdit({ ...edit, _tarifa: e.target.value })} /></label>}
            <label>Activo<select value={edit.activo ? 'Sí' : 'No'} onChange={(e) => setEdit({ ...edit, activo: e.target.value === 'Sí' })}><option>Sí</option><option>No</option></select></label>
          </div>
          {edit.id && edit.tiene_pin && edit.area && <p className="tenue pequeño">PIN de la tablet creado · <button type="button" className="btn-link" onClick={() => reiniciarPin(edit)}>Reiniciar PIN</button></p>}
          <p className="tenue pequeño">Si cambias el nombre, se actualiza también en las OT y horas de Diseño.</p>
          <div className="acciones"><button type="button" className="btn btn-sec" onClick={() => setEdit(null)}>Cancelar</button><button className="btn btn-ok">Guardar</button></div>
        </form>
      </Modal>}
    </div>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import * as M from '../../nomina/motor.js'
import { hoyCO, pesos, num, todas, opcionesSemana, empleadosMotor, porId, fechaCorta } from '../../nomina/datos.js'
import { archivoBancolombia, descargarTabla } from '../../nomina/xlsx.js'
import { AlertasFaltantes, calcularFaltantes } from './Jornada.jsx'
import { useOrden } from '../../nomina/orden.jsx'

const C = M.CATEGORIAS
const NOMBRES = { HED: 'Extra diurna', HEN: 'Extra nocturna', RN: 'Recargo nocturno', HDF: 'Dominical/festiva diurna', HNDF: 'Dominical/festiva nocturna', HEDF: 'Extra dom./fest. diurna', HENF: 'Extra dom./fest. nocturna' }

// Filas de la tabla nomina_horas_extra para una semana, calculadas de la jornada
function filaHE(semana, inicio, id, emp, h, cfg) {
  const c = M.calcularHorasExtra(emp, h, cfg)
  return { semana, semana_inicio: inicio, empleado_id: id, nombre: emp.Nombre, area: emp.Area || null, valor_hora: c.ValorHora,
    ...Object.fromEntries(C.map((k) => [k.toLowerCase(), Number(h[k]) || 0])), ...Object.fromEntries(C.map((k) => ['v_' + k.toLowerCase(), c['Valor' + k]])), total: c.TotalHorasExtra,
    actualizado: new Date().toISOString() }
}
const igualHoras = (g, h) => C.every((k) => Math.abs((Number(g?.[k.toLowerCase()]) || 0) - (Number(h[k]) || 0)) < 0.005)

// El cuadro semanal es SIEMPRE lo que dice la jornada: se calcula y se guarda solo.
// Se sincronizan la semana en curso, la anterior y toda semana con jornadas registradas o corregidas después de lo guardado
// (las semanas viejas que nadie ha tocado no se recalculan, para no cambiar lo ya pagado con el salario de hoy).
async function sincronizar(datos, emps, empPorId, cfg, festivos, soloSemana) {
  const hoy = hoyCO(), vie = M.viernesDeSemana(hoy)
  const fijas = new Set([vie, M.fechaISOMasDias(vie, -7)])
  const cambios = []
  for (const g of ['industrial', 'litografia']) {
    const ids = new Set(M.empleadosParaHorasExtra(emps, g).map((e) => e.ID_Empleado))
    const tsJ = {}
    datos.jornadas.forEach((j) => { if (j.grupo !== g || !j.fecha) return; const w = M.viernesDeSemana(j.fecha); if (!tsJ[w] || (j.actualizado || '') > tsJ[w]) tsJ[w] = j.actualizado || '' })
    const heW = {}
    datos.he.forEach((r) => { if (!ids.has(r.empleado_id)) return; const w = r.semana_inicio || M.semanaInicioDeLabel(r.semana); (heW[w] = heW[w] || {})[r.empleado_id] = r })
    // Las semanas confirmadas (ya listas para pagar o pagadas) no cambian solas
    const conf = new Set(datos.semanas.filter((x) => x.grupo === g).map((x) => x.semana_inicio))
    const semanas = soloSemana ? (soloSemana.grupo === g ? [soloSemana.inicio] : [])
      : Object.keys(tsJ).filter((w) => !conf.has(w) && (fijas.has(w) || (heW[w] && Object.values(heW[w]).some((r) => (r.actualizado || '') < tsJ[w]))))
    for (const w of semanas) {
      const semana = M.etiquetaSemana(w)
      const calc = M.calcularHorasExtraDesdeJornada(datos.jornadas, M.fechasDeSemana(w), g, cfg, festivos)
      ids.forEach((id) => {
        const h = Object.fromEntries(C.map((k) => [k, M.redondear2((calc[id] || {})[k] || 0)]))
        const g0 = (heW[w] || {})[id] || datos.he.find((r) => r.semana === semana && r.empleado_id === id)
        if (igualHoras(g0, h)) return
        if (empPorId[id]) cambios.push(filaHE(semana, w, id, empPorId[id], h, cfg))
      })
    }
  }
  for (let i = 0; i < cambios.length; i += 500) await q(sb.from('nomina_horas_extra').upsert(cambios.slice(i, i + 500), { onConflict: 'semana,empleado_id' }))
  return cambios.length
}

export default function HorasExtra({ config, empleados, soloLectura, perfil }) {
  const { cfg, festivos } = config
  const emps = useMemo(() => empleadosMotor(empleados), [empleados])
  const empPorId = useMemo(() => porId(emps), [emps])
  const [datos, setDatos] = useState(null) // { jornadas, he }
  const [semana, setSemana] = useState(() => opcionesSemana().anterior)
  const [grupo, setGrupo] = useState('industrial')
  const [error, setError] = useState('')
  const [sinc, setSinc] = useState('') // '', 'actualizando', 'ok', 'error'
  const [vista, setVista] = useState('cuadro')
  const [banco, setBanco] = useState(null)
  const corriendo = useRef(false)

  const cargar = useCallback(async () => {
    try {
      const [jornadas, he, semanas, borradores] = await Promise.all([todas('jornadas'), todas('nomina_horas_extra'),
        todas('nomina_semanas', (x) => x, 'semana_inicio').catch(() => []), q(sb.from('jornadas_borrador').select('grupo, fecha')).catch(() => [])])
      const d = { jornadas, he, semanas, borradores }
      setDatos(d); setError('')
      return d
    } catch (e) { setError(e.message) }
  }, [])
  // Carga y deja la tabla guardada igual a la jornada (quien no puede editar solo ve lo calculado)
  const cargarYSincronizar = useCallback(async () => {
    if (corriendo.current) return
    corriendo.current = true
    try {
      const d = await cargar()
      if (!d || soloLectura || !emps.length) return
      setSinc('actualizando')
      const n = await sincronizar(d, emps, empPorId, cfg, festivos)
      if (n) await cargar()
      setSinc('ok')
    } catch (e) { setSinc('error'); setError('No se pudo actualizar el cuadro con la jornada: ' + e.message) } finally { corriendo.current = false }
  }, [cargar, soloLectura, emps, empPorId, cfg, festivos])
  useEffect(() => { cargarYSincronizar() }, [cargarYSincronizar])
  useEnVivo(cargarYSincronizar, ['jornadas', 'nomina_horas_extra', 'nomina_semanas', 'jornadas_borrador'])

  const inicio = M.semanaInicioDeLabel(semana)
  const fechas = useMemo(() => M.fechasDeSemana(inicio), [inicio])
  const cadena = useMemo(() => (datos ? M.calcularCadenaDescuentosHE(datos.jornadas, datos.he, empPorId, cfg, festivos) : null), [datos, empPorId, cfg, festivos])
  const desdeJornada = useMemo(() => (datos ? M.calcularHorasExtraDesdeJornada(datos.jornadas, fechas, grupo, cfg, festivos) : {}), [datos, fechas, grupo, cfg, festivos])
  const opciones = useMemo(() => opcionesSemana(datos ? [...new Set(datos.he.map((r) => r.semana))] : []), [datos])

  const confirmada = datos?.semanas.find((x) => x.semana_inicio === inicio && x.grupo === grupo) || null
  // El cuadro: lo que dice la jornada. Si la semana está confirmada, lo confirmado (y se avisa si la jornada cambió después)
  const filas = useMemo(() => {
    const guardado = Object.fromEntries((datos?.he || []).filter((r) => r.semana === semana).map((r) => [r.empleado_id, r]))
    return M.empleadosParaHorasExtra(emps, grupo)
      .sort((a, b) => (a.Area || '').localeCompare(b.Area || '', 'es') || (a.Nombre || '').localeCompare(b.Nombre || '', 'es'))
      .map((e) => {
        const j = Object.fromEntries(C.map((c) => [c, M.redondear2((desdeJornada[e.ID_Empleado] || {})[c] || 0)]))
        const g = guardado[e.ID_Empleado]
        const h = confirmada ? Object.fromEntries(C.map((c) => [c, Number(g?.[c.toLowerCase()]) || 0])) : j
        return { id: e.ID_Empleado, nombre: e.Nombre, area: e.Area, ...h, difiere: !!confirmada && !igualHoras(g, j), jornada: j }
      })
  }, [datos, semana, emps, grupo, desdeJornada, confirmada])
  const diferencias = filas.filter((f) => f.difiere)

  // Para confirmar: la semana terminó, cada día laboral tiene jornada registrada y no hay días a medio registrar
  const fin = M.fechaISOMasDias(inicio, 6)
  const conJornada = new Set((datos?.jornadas || []).filter((j) => j.grupo === grupo).map((j) => j.fecha))
  const faltan = fechas.filter((d) => M.esDiaLaboralNormal(d, festivos) && !conJornada.has(d))
  const aMedias = [...new Set((datos?.borradores || []).filter((b) => b.grupo === grupo && fechas.includes(b.fecha)).map((b) => b.fecha))].sort()
  const motivoNo = fin >= hoyCO() ? 'La semana aún no termina (va hasta el jueves ' + fechaCorta(fin).slice(0, 5) + ').'
    : faltan.length ? `Faltan jornadas por registrar: ${faltan.map((d) => fechaCorta(d).slice(0, 5)).join(', ')}.`
    : aMedias.length ? `Hay jornadas a medio registrar (sin guardar): ${aMedias.map((d) => fechaCorta(d).slice(0, 5)).join(', ')}.` : ''
  const [confirmando, setConfirmando] = useState(false)
  const confirmar = async () => {
    setError('')
    try {
      setConfirmando(true)
      await sincronizar(datos, emps, empPorId, cfg, festivos, { grupo, inicio }) // deja lo guardado exactamente igual a la jornada
      await q(sb.from('nomina_semanas').upsert({ semana_inicio: inicio, grupo, confirmada_en: new Date().toISOString(), confirmada_por: perfil?.nombre || null }, { onConflict: 'semana_inicio,grupo' }))
      await cargar()
    } catch (e) { setError(e.message) } finally { setConfirmando(false) }
  }
  const quitarConfirmacion = async () => {
    setError('')
    try { setConfirmando(true); await q(sb.from('nomina_semanas').delete().eq('semana_inicio', inicio).eq('grupo', grupo)); await cargarYSincronizar() } catch (e) { setError(e.message) } finally { setConfirmando(false) }
  }

  const calc = (f) => {
    const emp = empPorId[f.id]
    const h = Object.fromEntries(C.map((c) => [c, Number(f[c]) || 0]))
    const v = M.calcularHorasExtra(emp, h, cfg)
    const debe = (cadena?.descuentos[f.id] || {})[inicio] || 0
    const saldoAnt = cadena ? M.saldoAntesDeSemana(cadena, f.id, inicio) : 0
    const d = M.aplicarDescuentoHoras(h, saldoAnt + debe, emp, cfg)
    return { ...v, debe, saldoAnt, aplicado: d, neto: Math.max(0, v.TotalHorasExtra - d.ValorDescuento) }
  }
  const totales = filas.reduce((a, f) => { const c = calc(f); a.bruto += c.TotalHorasExtra; a.neto += c.neto; return a }, { bruto: 0, neto: 0 })

  // El archivo del banco sale de lo mismo que se ve en el cuadro
  const prepararBanco = () => {
    try {
      setError('')
      const ids = new Set(filas.map((f) => f.id))
      setBanco(M.datosBancolombiaHorasExtra(semana, datos.he.filter((r) => r.semana === semana && ids.has(r.empleado_id)), empPorId, cadena, cfg, hoyCO()))
    } catch (e) { setError(e.message) }
  }

  if (!datos) return error ? <Aviso>{error}</Aviso> : <Cargando />
  return (
    <div>
      <div className="barra-horas">
        <select value={semana} onChange={(e) => setSemana(e.target.value)}>
          {opciones.lista.map((s) => <option key={s} value={s}>{s}{s === opciones.actual ? ' (en curso)' : ''}</option>)}
        </select>
        <div className="segmentado">
          <button className={grupo === 'industrial' ? 'sel' : ''} onClick={() => setGrupo('industrial')}>Industrial</button>
          <button className={grupo === 'litografia' ? 'sel' : ''} onClick={() => setGrupo('litografia')}>Litografía</button>
        </div>
        <div className="segmentado">
          {[['cuadro', 'Cuadro'], ['resumen', 'Resumen de la semana'], ['saldos', 'Saldos pendientes']].map(([v, t]) => <button key={v} className={vista === v ? 'sel' : ''} onClick={() => setVista(v)}>{t}</button>)}
        </div>
        {confirmada ? <Badge tone="ok" title={`Confirmada el ${new Date(confirmada.confirmada_en).toLocaleString('es-CO')}${confirmada.confirmada_por ? ' por ' + confirmada.confirmada_por : ''}`}>Confirmada · lista para pagar</Badge>
          : sinc === 'actualizando' ? <Badge tone="info">Actualizando con la jornada…</Badge> : sinc === 'error' ? <Badge tone="bad">Sin actualizar</Badge>
          : <Badge tone="warn" title="El cuadro se calcula y se guarda solo cada vez que cambia la jornada">Sin confirmar · al día con la jornada</Badge>}
        <button className="btn btn-sec btn-sm" disabled={!confirmada} title={confirmada ? '' : 'Primero confirma la semana'} onClick={prepararBanco}>Archivo Bancolombia</button>
        {!soloLectura && !confirmada && <button className="btn btn-ok btn-sm" disabled={!!motivoNo || confirmando} title={motivoNo || 'Deja la semana fija y lista para pagar'} onClick={confirmar}>{confirmando ? 'Confirmando…' : 'Confirmar semana'}</button>}
        {!soloLectura && confirmada && <button className="btn-link pequeño" disabled={confirmando} onClick={quitarConfirmacion} title="Vuelve a calcularse sola desde la jornada">Quitar confirmación</button>}
        {vista === 'cuadro' && <span className="empuja pagos-total">A pagar <b>{pesos(totales.neto)}</b></span>}
      </div>
      <Aviso>{error}</Aviso>
      {!confirmada && motivoNo && !soloLectura && <p className="tenue pequeño">Para confirmar: {motivoNo}</p>}
      {confirmada && diferencias.length > 0 && (
        <Aviso tipo="warn">La jornada cambió después de confirmar esta semana: {diferencias.length} persona(s) tienen horas distintas a las confirmadas
          ({diferencias.map((f) => `${f.nombre}: ${C.filter((k) => Math.abs((Number(f[k]) || 0) - f.jornada[k]) >= 0.005).map((k) => `${k} ${num(Number(f[k]) || 0)} → ${num(f.jornada[k])}`).join(', ')}`).join(' · ')}).
          El cuadro muestra lo confirmado. Si hay que pagar la diferencia, quita la confirmación (el cuadro se actualiza con la jornada) y vuelve a confirmar.</Aviso>
      )}
      {vista === 'cuadro' && <>
        <AlertasFaltantes soloAnterior f={calcularFaltantes([...new Set(datos.jornadas.filter((j) => j.grupo === grupo).map((j) => j.fecha))], festivos)} />
        {soloLectura && <div className="aviso-consulta">Solo consulta y exportación.</div>}
        <div className="tabla-cont">
          <table className="tabla tabla-pagos">
            <thead><tr><th>Nombre</th><th>Área</th>{C.map((c) => <th key={c} title={NOMBRES[c]} className="num">{c}</th>)}<th className="num">Valor hora</th><th className="num">Extras (bruto)</th><th title="Horas por devolver (descanso nocturno / llegadas tarde / lo debe todo)">Descuento por devolver (h)</th><th className="num">Neto a pagar</th><th className="num">Saldo pendiente (h)</th></tr></thead>
            <tbody>
              {filas.map((f) => {
                const c = calc(f)
                return (
                  <tr key={f.id} className={f.difiere ? 'fila-editada' : ''}>
                    <td><b>{f.nombre}</b>{f.difiere && <div className="tenue">la jornada cambió</div>}</td>
                    <td className="tenue">{f.area}</td>
                    {C.map((k) => <td key={k} className="num">{Number(f[k]) ? num(Number(f[k])) : ''}</td>)}
                    <td className="num">{pesos(c.ValorHora)}</td>
                    <td className="num">{pesos(c.TotalHorasExtra)}</td>
                    <td className="num">{c.aplicado.AplicadoTotal > 0 || c.saldoAnt > 0 || c.debe > 0
                      ? <span title={`Debe esta semana: ${c.debe} h · saldo anterior: ${c.saldoAnt} h · queda: ${c.aplicado.SaldoFinal} h`}>{c.aplicado.AplicadoTotal} h ({M.textoAplicado(c.aplicado.Aplicado) || '—'})</span> : ''}</td>
                    <td className="num"><b>{pesos(c.neto)}</b></td>
                    <td className="num">{c.aplicado.SaldoFinal || ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="pagos-pie">
          <span>Bruto: <b>{pesos(totales.bruto)}</b> · A pagar: <b>{pesos(totales.neto)}</b></span>
        </div>
        <p className="ayuda-txt">El cuadro sale siempre de la Jornada (viernes a jueves) y se guarda solo: si hay que corregir horas, se corrige la jornada de ese día. Cuando la semana termina y todas sus jornadas están registradas, "Confirmar semana" la deja fija y habilita el archivo del banco. El descuento por horas por devolver se aplica sobre HED, HEN, HEDF y HENF, en ese orden.</p>
      </>}
      {vista === 'resumen' && <Resumen datos={datos} semana={semana} fechas={fechas} grupo={grupo} cfg={cfg} festivos={festivos} cadena={cadena} inicio={inicio} emps={emps} />}
      {vista === 'saldos' && <Saldos cadena={cadena} empPorId={empPorId} grupo={grupo} />}
      {banco && <ModalBanco res={banco} tipo="HORAS_EXTRA" onClose={() => setBanco(null)} />}
    </div>
  )
}

// Filas día a día con horas extra (jornada y 2ª jornada) de una semana, para los empleados del grupo
function detalleDias(datos, fechas, grupo, cfg, festivos, ids) {
  const filas = []
  datos.jornadas.filter((j) => j.grupo === grupo && ids.has(j.empleado_id)).forEach((j) => {
    M.segmentosDeJornada(j, cfg, festivos).forEach((s) => {
      if (!fechas.includes(s.Fecha)) return
      const tot = M.redondear2(C.reduce((a, c) => a + s.Clasif[c], 0))
      if (tot > 0) filas.push({ id: j.empleado_id, nombre: j.nombre, area: j.area || '', fecha: s.Fecha, jornada: s.Segunda ? '' : `${j.entrada || ''}–${j.salida || ''}`, segunda: s.Segunda ? `${j.seg_entrada}–${j.seg_salida}` : '', ...s.Clasif, tot })
    })
  })
  return filas
}
const diaCorto = (iso) => `${M.DIAS_SEMANA[M.diaSemana(iso)].slice(0, 3)} ${fechaCorta(iso).slice(0, 5)}`

// Resumen de la semana: qué días hicieron horas extra, descuentos por descansos/llegadas tarde y neto (igual que la hoja)
function Resumen({ datos, semana, fechas, grupo, cfg, festivos, cadena, inicio, emps }) {
  const [filtro, setFiltro] = useState('')
  const { ordenar, th } = useOrden()
  const empPorId = Object.fromEntries(M.empleadosParaHorasExtra(emps, grupo).map((e) => [e.ID_Empleado, e]))
  const ids = new Set(Object.keys(empPorId))
  const det = detalleDias(datos, fechas, grupo, cfg, festivos, ids)
  const guardado = {}, guardadoHoras = {}
  datos.he.filter((r) => r.semana === semana && ids.has(r.empleado_id)).forEach((r) => {
    guardado[r.empleado_id] = (guardado[r.empleado_id] || 0) + (Number(r.total) || 0)
    const h = guardadoHoras[r.empleado_id] || (guardadoHoras[r.empleado_id] = Object.fromEntries(C.map((c) => [c, 0])))
    C.forEach((c) => { h[c] += Number(r[c.toLowerCase()]) || 0 })
  })
  const porEmp = {}
  const fila = (id) => (porEmp[id] = porEmp[id] || { id, nombre: empPorId[id].Nombre, area: empPorId[id].Area || '', dias: [], descansos: [], tardanzas: [], ...Object.fromEntries(C.map((c) => [c, 0])), total: 0 })
  det.forEach((f) => { const e = fila(f.id); e.dias.push(f.fecha); C.forEach((c) => { e[c] += f[c] }); e.total += f.tot })
  const extra = []
  if (cadena) {
    cadena.descansos.forEach((d) => { if (!ids.has(d.ID_Empleado) || d.SemanaInicio !== inicio) return; fila(d.ID_Empleado).descansos.push(d); extra.push({ id: d.ID_Empleado, nombre: d.Nombre, fecha: d.Fecha, nota: d.Laboral ? `${d.Tipo === 'debe' ? 'Lo debe todo' : 'Descanso nocturno'}: ${d.Horas} h por devolver` : `${d.Tipo === 'debe' ? 'Lo debe todo' : 'Descanso'} en día no laboral: no genera horas` }) })
    cadena.tardanzas.forEach((t) => { if (!ids.has(t.ID_Empleado) || t.SemanaInicio !== inicio) return; fila(t.ID_Empleado).tardanzas.push(t); extra.push({ id: t.ID_Empleado, nombre: t.Nombre, fecha: t.Fecha, nota: `Llegó ${t.Entrada} (${t.Minutos} min tarde = ${t.Horas} h)` }) })
    Object.keys(guardado).forEach((id) => { if (guardado[id] > 0) fila(id) })
    Object.keys(cadena.porEmpleado).forEach((id) => { if (ids.has(id) && M.saldoAntesDeSemana(cadena, id, inicio) > 0) fila(id) })
  }
  const lista = Object.values(porEmp).map((e) => {
    C.forEach((c) => { e[c] = M.redondear2(e[c]) }); e.total = M.redondear2(e.total)
    e.fest = M.redondear2(e.HDF + e.HNDF + e.HEDF + e.HENF)
    const base = guardado[e.id] !== undefined ? guardadoHoras[e.id] : Object.fromEntries(C.map((c) => [c, e[c]]))
    e.bruto = guardado[e.id] !== undefined ? guardado[e.id] : M.calcularHorasExtra(empPorId[e.id], base, cfg).TotalHorasExtra
    e.debe = M.redondear2(e.descansos.reduce((a, d) => a + (d.Horas || 0), 0) + e.tardanzas.reduce((a, t) => a + t.Horas, 0))
    e.saldoAnt = cadena ? M.saldoAntesDeSemana(cadena, e.id, inicio) : 0
    const r = M.aplicarDescuentoHoras(base, e.saldoAnt + e.debe, empPorId[e.id], cfg)
    e.aplicado = r; e.neto = Math.max(0, e.bruto - r.ValorDescuento)
    e.dias = [...new Set(e.dias)].sort()
    e.novedades = [...e.descansos.map((d) => `${d.Tipo === 'debe' ? 'lo debe todo' : 'descanso'} ${fechaCorta(d.Fecha).slice(0, 5)}`), ...e.tardanzas.map((t) => `tarde ${fechaCorta(t.Fecha).slice(0, 5)} (${t.Minutos} min)`)].join(', ')
    return e
  }).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  const enc = ['Empleado', 'Área', 'Días con horas', 'Fechas', 'HED', 'HEN', 'RN', 'Dom./festivo', 'Total horas', 'Extras (bruto)', 'Descansos y llegadas tarde', 'Descuento (h)', 'Saldo anterior (h)', 'Neto a pagar', 'Saldo pendiente (h)']
  const filasX = lista.map((e) => [e.nombre, e.area, e.dias.length, e.dias.map((d) => fechaCorta(d).slice(0, 5)).join(', '), e.HED, e.HEN, e.RN, e.fest, e.total, Math.round(e.bruto), e.novedades, e.aplicado.AplicadoTotal, e.saldoAnt, Math.round(e.neto), e.aplicado.SaldoFinal])
  const detalle = [...det, ...extra.map((x) => ({ ...x, nota: x.nota }))].filter((f) => !filtro || f.id === filtro).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || a.fecha.localeCompare(b.fecha))
  return (
    <div>
      <div className="barra-horas">
        <span className="tenue">{grupo === 'industrial' ? 'Industrial' : 'Litografía'} · {semana}</span>
        <button className="btn btn-sec btn-sm empuja" onClick={() => descargarTabla(`Resumen_HE_${grupo}.xlsx`, enc, filasX)}>Descargar resumen (Excel)</button>
      </div>
      <div className="tabla-cont"><table className="tabla tabla-pagos">
        <thead><tr>{enc.map((t, i) => th(i, t, { className: i >= 4 && i !== 10 ? 'num' : '' }))}</tr></thead>
        <tbody>{ordenar(lista, (e, k) => filasX[lista.indexOf(e)][k]).map((e) => <tr key={e.id}><td><b>{e.nombre}</b></td><td className="tenue">{e.area}</td><td className="num">{e.dias.length || ''}</td><td className="tenue">{e.dias.map(diaCorto).join(', ')}</td>
          {['HED', 'HEN', 'RN', 'fest', 'total'].map((k) => <td key={k} className="num">{e[k] ? num(e[k]) : ''}</td>)}
          <td className="num">{pesos(e.bruto)}</td><td className="tenue">{e.novedades}</td><td className="num">{e.aplicado.AplicadoTotal || ''}</td><td className="num">{e.saldoAnt || ''}</td>
          <td className="num"><b>{pesos(e.neto)}</b></td><td className="num">{e.aplicado.SaldoFinal || ''}</td></tr>)}</tbody>
      </table>{!lista.length && <p className="tenue">Nadie tuvo horas extra, descansos ni llegadas tarde esa semana.</p>}</div>
      <div className="barra-horas" style={{ marginTop: 16 }}>
        <h3 style={{ margin: 0 }}>Detalle día por día</h3>
        <select value={filtro} onChange={(e) => setFiltro(e.target.value)}><option value="">Todos los empleados</option>{lista.map((e) => <option key={e.id} value={e.id}>{e.nombre}</option>)}</select>
        <button className="btn btn-sec btn-sm empuja" onClick={() => descargarTabla(`Detalle_HE_${grupo}.xlsx`, ['Empleado', 'Fecha', 'Día', 'Jornada', '2ª jornada', ...C, 'Total', 'Nota'],
          detalle.map((f) => [f.nombre, f.fecha, M.DIAS_SEMANA[M.diaSemana(f.fecha)], f.jornada || '', f.segunda || '', ...C.map((c) => f[c] || 0), f.tot || 0, f.nota || '']))}>Descargar detalle (Excel)</button>
      </div>
      <div className="tabla-cont"><table className="tabla tabla-pagos">
        <thead><tr><th>Empleado</th><th>Fecha</th><th>Jornada</th><th>2ª jornada</th>{C.map((c) => <th key={c} className="num">{c}</th>)}<th className="num">Total</th></tr></thead>
        <tbody>{detalle.map((f, i) => <tr key={i}><td>{f.nombre}</td><td>{diaCorto(f.fecha)}</td>
          {f.nota ? <td colSpan={C.length + 3} className="tenue">{f.nota}</td> : <><td className="tenue">{f.jornada}</td><td className="tenue">{f.segunda}</td>{C.map((c) => <td key={c} className="num">{f[c] ? num(f[c]) : ''}</td>)}<td className="num"><b>{num(f.tot)}</b></td></>}</tr>)}</tbody>
      </table></div>
    </div>
  )
}

// Saldos pendientes por descansos nocturnos y llegadas tarde, con su historial (igual que la hoja)
export function Saldos({ cadena, empPorId, grupo }) {
  const [filtro, setFiltro] = useState('')
  const { ordenar, th } = useOrden()
  if (!cadena) return null
  const res = {}, movs = []
  const r = (id, nombre, area) => (res[id] = res[id] || { id, nombre: nombre || empPorId[id]?.Nombre || id, area: area || empPorId[id]?.Area || '', desc: 0, tarde: 0, gen: 0, descontadas: 0, saldo: 0 })
  const rango = (w) => `${fechaCorta(w).slice(0, 5)} al ${fechaCorta(M.fechaISOMasDias(w, 6)).slice(0, 5)}`
  cadena.descansos.forEach((d) => { const x = r(d.ID_Empleado, d.Nombre, d.Area); x.gen = M.redondear2(x.gen + (d.Horas || 0)); x.desc = M.redondear2(x.desc + (d.Horas || 0))
    movs.push({ id: d.ID_Empleado, nombre: x.nombre, fecha: d.Fecha, tipo: d.Tipo === 'debe' ? 'Lo debe todo' : 'Descanso', semana: rango(d.SemanaInicio), horas: d.Horas || 0, detalle: d.Laboral ? `${d.Tipo === 'debe' ? 'No trabajó y lo debe todo' : 'Día de descanso por turno nocturno'}: se deben ${d.Horas} h` : 'Cae en día no laboral: no genera horas por devolver', orden: d.Fecha + '1' }) })
  cadena.tardanzas.forEach((t) => { const x = r(t.ID_Empleado, t.Nombre, t.Area); x.gen = M.redondear2(x.gen + t.Horas); x.tarde = M.redondear2(x.tarde + t.Horas)
    movs.push({ id: t.ID_Empleado, nombre: x.nombre, fecha: t.Fecha, tipo: 'Llegada tarde', semana: rango(t.SemanaInicio), horas: t.Horas, detalle: `Llegó a las ${t.Entrada} (${t.Minutos} min tarde)${t.Observacion ? ' · ' + t.Observacion : ''}`, orden: t.Fecha + '1' }) })
  Object.entries(cadena.porEmpleado).forEach(([id, sem]) => Object.keys(sem).sort().forEach((w) => { const c = sem[w], x = r(id); x.saldo = c.SaldoFinal
    if (c.AplicadoTotal > 0) { x.descontadas = M.redondear2(x.descontadas + c.AplicadoTotal)
      movs.push({ id, nombre: x.nombre, fecha: M.fechaISOMasDias(w, 6), tipo: 'Descuento', semana: rango(w), horas: -c.AplicadoTotal, detalle: `Se descontaron ${c.AplicadoTotal} h de las extras de esa semana (${M.textoAplicado(c.Aplicado)})${c.SaldoFinal > 0 ? ` · quedan ${c.SaldoFinal} h pendientes` : ' · saldo saldado'}`, orden: M.fechaISOMasDias(w, 7) + '2' }) } }))
  // Con grupo (Industrial / Litografía) solo se muestra la gente de ese grupo, según su área
  const delGrupo = (x) => !grupo || (grupo === 'litografia') === M.esAreaLitografia(empPorId[x.id]?.Area || x.area)
  const lista = Object.values(res).filter(delGrupo).sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre, 'es'))
  if (!lista.length) return <div className="vacio">No hay horas pendientes por devolver{grupo ? ` en ${grupo === 'litografia' ? 'Litografía' : 'Industrial'}` : ''}.</div>
  const ids = new Set(lista.map((x) => x.id))
  const mv = movs.filter((m) => ids.has(m.id) && (!filtro || m.id === filtro)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es') || (a.orden < b.orden ? -1 : a.orden > b.orden ? 1 : 0))
  const enc = ['Empleado', 'Área', 'Por descansos (h)', 'Por llegadas tarde (h)', 'Total generadas', 'Horas ya descontadas', 'Saldo pendiente (h)']
  return (
    <div>
      <div className="barra-horas"><span className="tenue">Un día de descanso por turno nocturno (en día laboral) equivale a {cadena.horasDia} h. Las llegadas tarde cuentan desde el {fechaCorta(M.FECHA_INICIO_SALDO_TARDANZAS)}.</span>
        <button className="btn btn-sec btn-sm empuja" onClick={() => descargarTabla('Saldos_horas_por_devolver.xlsx', enc, lista.map((x) => [x.nombre, x.area, x.desc, x.tarde, x.gen, x.descontadas, x.saldo]))}>Descargar (Excel)</button></div>
      <div className="tabla-cont"><table className="tabla tabla-pagos">
        <thead><tr>{enc.map((t, i) => th(i, t, { className: i > 1 ? 'num' : '' }))}</tr></thead>
        <tbody>{ordenar(lista, (x, k) => [x.nombre, x.area, x.desc, x.tarde, x.gen, x.descontadas, x.saldo][k]).map((x) => <tr key={x.id}><td><b>{x.nombre}</b></td><td className="tenue">{x.area}</td><td className="num">{x.desc}</td><td className="num">{x.tarde}</td><td className="num">{x.gen}</td><td className="num">{x.descontadas}</td><td className="num"><b>{x.saldo}</b></td></tr>)}</tbody>
      </table></div>
      <div className="barra-horas" style={{ marginTop: 16 }}>
        <h3 style={{ margin: 0 }}>Historial de movimientos</h3>
        <select value={filtro} onChange={(e) => setFiltro(e.target.value)}><option value="">Todos los empleados</option>{lista.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select>
      </div>
      <div className="tabla-cont"><table className="tabla tabla-pagos">
        <thead><tr><th>Empleado</th><th>Fecha</th><th>Movimiento</th><th>Semana del turno</th><th className="num">Horas</th><th>Detalle</th></tr></thead>
        <tbody>{mv.map((m, i) => <tr key={i}><td>{m.nombre}</td><td>{diaCorto(m.fecha)}</td><td>{m.tipo}</td><td className="tenue">{m.semana}</td><td className="num">{m.horas > 0 ? '+' : ''}{m.horas}</td><td className="tenue">{m.detalle}</td></tr>)}</tbody>
      </table></div>
    </div>
  )
}

export function ModalBanco({ res, tipo, onClose }) {
  const total = res.filas.reduce((a, f) => a + f.ValorTransaccion, 0)
  return (
    <Modal titulo="Archivo de pago Bancolombia" onClose={onClose} ancho={720}>
      <p><b>{res.filas.length}</b> pagos por <b>{pesos(total)}</b> — {res.quincena || res.semana}</p>
      {res.descuentos?.length > 0 && <Aviso tipo="warn"><b>Descuentos aplicados:</b><ul>{res.descuentos.map((d, i) => <li key={i}>{d}</li>)}</ul></Aviso>}
      {res.excluidos.length > 0 && <Aviso tipo="warn"><b>No se incluyen:</b><ul>{res.excluidos.map((d, i) => <li key={i}>{d}</li>)}</ul></Aviso>}
      <div className="tabla-cont" style={{ maxHeight: 300 }}><table className="tabla"><tbody>{res.filas.map((f, i) => <tr key={i}><td>{f.NombreBeneficiario}</td><td className="num">{pesos(f.ValorTransaccion)}</td></tr>)}</tbody></table></div>
      <div className="pagos-pie">
        <button className="btn btn-sec" onClick={() => descargarTabla('Detalle_pago.xlsx', ['Nombre', 'Documento', 'Banco', 'Cuenta', 'Valor'], res.filas.map((f) => [f.NombreBeneficiario, f.NitBeneficiario, f.CodigoBanco, f.NoCuentaBeneficiario, f.ValorTransaccion]))}>Descargar detalle</button>
        <button className="btn btn-ok" onClick={() => { archivoBancolombia(res, tipo); onClose() }}>Descargar archivo PAB</button>
      </div>
    </Modal>
  )
}

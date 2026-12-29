import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import * as M from '../../nomina/motor.js'
import { todas, siguienteId, ahoraTexto, fechaCorta, hoyCO, empleadosMotor, num, porId, pesos } from '../../nomina/datos.js'
import { descargarTabla } from '../../nomina/xlsx.js'
import { useOrden } from '../../nomina/orden.jsx'
import { HistorialLiquidaciones } from './Liquidaciones.jsx'

export default function Vacaciones({ config, empleados, soloLectura }) {
  const { festivos, cfg } = config
  const [pagar, setPagar] = useState(false)
  const [salida, setSalida] = useState(false)
  const emps = useMemo(() => empleadosMotor(empleados), [empleados])
  const [datos, setDatos] = useState(null)
  const hoy = hoyCO()
  const [error, setError] = useState(''), [ok, setOk] = useState('')
  const [hist, setHist] = useState(null)
  const { ordenar, th } = useOrden()

  const cargar = useCallback(async () => {
    try {
      const [vac, aus, liqs] = await Promise.all([todas('vacaciones'), todas('ausentismos'), q(sb.from('liquidaciones').select('*').in('tipo', ['Vacaciones en dinero', 'Vacaciones disfrutadas']).order('creado', { ascending: false }))])
      const det = liqs.length ? await q(sb.from('liquidaciones_detalle').select('*').in('liquidacion_id', liqs.map((l) => l.id)).order('nombre')) : []
      setDatos({ vac, aus, liqs, det }); setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['vacaciones', 'ausentismos', 'liquidaciones'])

  if (!datos) return error ? <Aviso>{error}</Aviso> : <Cargando />
  const saldos = M.saldoVacaciones(emps, datos.vac, datos.aus, hoy)
  // Registros de la persona: períodos históricos de esta pestaña + ausencias tipo "Vacaciones" (desde donde se registran ahora)
  const delEmp = hist ? [...datos.vac.filter((v) => v.empleado_id === hist).map((v) => ({ ...v, fuente: v.tipo === 'Saldo inicial' ? 'Saldo inicial (Excel)' : v.tipo === 'Compensadas' ? 'Pagadas en dinero' : v.liquidacion_id ? 'Pagadas al salir' : 'Vacaciones (histórico)' })),
    ...datos.aus.filter((a) => a.empleado_id === hist && a.tipo === 'Vacaciones' && a.estado !== 'Cancelado').map((a) => ({ ...a, fuente: 'Ausentismos' }))]
    .sort((a, b) => b.fecha_inicio.localeCompare(a.fecha_inicio)) : []
  return (
    <div>
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
      <div className="barra-horas">
        <h3 style={{ margin: 0 }}>Saldo de vacaciones al {fechaCorta(hoy)}</h3>
        <button className="btn btn-sec btn-sm" onClick={() => descargarTabla('Saldo_vacaciones.xlsx', ['ID', 'Nombre', 'Área', 'Ingreso', 'Causados', 'Disfrutados', 'Pagados en dinero', 'Saldo', 'Saldo inicial (Excel, corte 01/09/2026)'],
          saldos.map((s) => [s.ID_Empleado, s.Nombre, s.Area, s.FechaIngreso, s.DiasCausados, s.DiasDisfrutados, s.DiasCompensados, s.SaldoPendiente, s.SaldoInicialExcel ?? '']))}>Exportar Excel</button>
        {!soloLectura && <button className="btn btn-sm btn-ok" onClick={() => { setOk(''); setSalida(true) }}>Liquidar salida a vacaciones</button>}
        {!soloLectura && <button className="btn btn-sm btn-sec" onClick={() => { setOk(''); setPagar(true) }}>Liquidar vacaciones en dinero</button>}
        <span className="tenue empuja">Las vacaciones se pagan al salir: «Liquidar salida a vacaciones» registra el período y la nómina descuenta esos días.</span>
      </div>
      <div className="tabla-cont"><table className="tabla tabla-pagos tabla-click">
        <thead><tr>{th('Nombre', 'Empleado')}{th('Area', 'Área')}{th('FechaIngreso', 'Fecha ingreso')}{th('DiasCausados', 'Días causados', { className: 'num' })}{th('DiasDisfrutados', 'Días disfrutados', { className: 'num' })}{th('DiasCompensados', 'Pagados en dinero', { className: 'num' })}{th('SaldoPendiente', 'Saldo pendiente', { className: 'num' })}{th('SaldoInicialExcel', 'Saldo inicial Excel', { className: 'num', title: 'Días pendientes según el control en Excel, corte 01/09/2026' })}</tr></thead>
        <tbody>{ordenar(saldos, (x, k) => x[k]).map((s) => (
          <tr key={s.ID_Empleado} onClick={() => setHist(s.ID_Empleado)}>
            <td><b>{s.Nombre}</b></td><td className="tenue">{s.Area}</td><td>{fechaCorta(s.FechaIngreso)}</td><td className="num">{num(s.DiasCausados, 1)}</td>
            <td className="num">{num(s.DiasDisfrutados)}</td><td className="num">{s.DiasCompensados ? num(s.DiasCompensados) : ''}</td><td className="num"><b className={s.SaldoPendiente < 0 ? 'mal-txt' : ''}>{num(s.SaldoPendiente, 1)}</b></td>
            <td className="num tenue">{s.SaldoInicialExcel !== null ? num(s.SaldoInicialExcel) : ''}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <p className="ayuda-txt">Causados = días calendario desde el ingreso ÷ 360 × 15. Disfrutados = períodos liquidados al salir + períodos históricos + ausencias tipo "Vacaciones" registradas en Ausentismos. Pagados en dinero = días compensados con «Liquidar vacaciones en dinero» (salario ÷ 30 × días); también se descuentan del saldo, y vuelven a él si se anula la liquidación. El "Saldo inicial Excel" es el dato que traía el control anterior; se muestra aparte y no altera el cálculo (igual que en la hoja). Haz clic en una persona para ver sus registros en una ventana.</p>
      <HistorialLiquidaciones titulo="Vacaciones pagadas al salir" liqs={datos.liqs.filter((l) => l.tipo === 'Vacaciones disfrutadas')} detalle={datos.det} empPorId={porId(emps)} cfg={cfg} soloLectura={soloLectura} recargar={cargar} />
      <HistorialLiquidaciones titulo="Vacaciones pagadas en dinero" liqs={datos.liqs.filter((l) => l.tipo === 'Vacaciones en dinero')} detalle={datos.det} empPorId={porId(emps)} cfg={cfg} soloLectura={soloLectura} recargar={cargar} />
      {pagar && <ModalVacDinero saldos={saldos} emps={emps} onClose={() => setPagar(false)} onListo={(id) => { setPagar(false); setOk(`Liquidación ${id} guardada: los días ya salieron del saldo. Ábrela abajo para el archivo Bancolombia.`); cargar() }} />}
      {salida && <ModalVacSalida saldos={saldos} emps={emps} festivos={festivos} onClose={() => setSalida(false)} onListo={(id) => { setSalida(false); setOk(`Liquidación ${id} guardada: el período quedó registrado, los días salieron del saldo y la nómina descontará esos días. Ábrela abajo para el archivo Bancolombia.`); cargar() }} />}
      {hist && <Modal titulo={`Vacaciones de ${saldos.find((s) => s.ID_Empleado === hist)?.Nombre || hist}`} onClose={() => setHist(null)} ancho={820}>
        <table className="tabla tabla-pagos"><thead><tr><th>ID</th><th>Fuente</th><th>Desde</th><th>Hasta</th><th className="num">Días</th><th>Observación</th><th>Estado</th></tr></thead>
          <tbody>{delEmp.map((v) => <tr key={v.fuente + v.id}><td>{v.id}</td><td>{v.fuente}</td><td>{fechaCorta(v.fecha_inicio)}</td><td>{fechaCorta(v.fecha_fin)}</td><td className="num">{num(v.dias_habiles)}</td>
            <td className="tenue">{v.observacion}</td><td><Badge tone={v.estado === 'Activo' ? 'ok' : 'muted'}>{v.estado}</Badge></td></tr>)}</tbody></table>
        {delEmp.length === 0 && <p className="tenue">Sin registros.</p>}
      </Modal>}
    </div>
  )
}

// Vacaciones compensadas en dinero: una o varias personas en la misma liquidación
function ModalVacDinero({ saldos, emps, onClose, onListo }) {
  const [filas, setFilas] = useState([{ empleado_id: '', dias: '', observacion: '' }])
  const [fecha, setFecha] = useState(hoyCO())
  const [nota, setNota] = useState('')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const sal = (id) => saldos.find((s) => s.ID_Empleado === id)
  const emp = (id) => emps.find((e) => e.ID_Empleado === id)
  const calc = filas.map((f) => {
    const e = emp(f.empleado_id), s = sal(f.empleado_id), dias = Number(f.dias) || 0
    return { ...f, e, s, diasN: dias, salario: e?.Salario || 0, valor: e ? M.valorVacacionesDinero(e.Salario, dias) : 0 }
  })
  const total = calc.reduce((a, f) => a + f.valor, 0)
  const set = (i, k, v) => setFilas((fs) => fs.map((f, j) => (j === i ? { ...f, [k]: v } : f)))
  const guardar = async () => {
    setError('')
    const ok = calc.filter((f) => f.e && f.diasN > 0)
    if (!ok.length) { setError('Elige al menos una persona y los días a pagar.'); return }
    if (new Set(ok.map((f) => f.empleado_id)).size !== ok.length) { setError('Hay una persona repetida.'); return }
    if (!window.confirm(`¿Guardar la liquidación de vacaciones en dinero: ${ok.length} ${ok.length === 1 ? 'persona' : 'personas'} por ${pesos(total)}? Los días salen del saldo de vacaciones.`)) return
    setGuardando(true)
    try {
      const id = await q(sb.rpc('guardar_liquidacion', { p_tipo: 'Vacaciones en dinero', p_periodo: fecha, p_fecha: fecha, p_nota: nota,
        p_filas: ok.map((f) => ({ empleado_id: f.empleado_id, nombre: f.e.Nombre, dias: f.diasN, salario: f.salario, base: f.salario, valor: f.valor, observacion: f.observacion })) }))
      onListo(id)
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }
  return (
    <Modal titulo="Liquidar vacaciones en dinero" onClose={onClose} ancho={900}>
      <p className="tenue" style={{ marginTop: 0 }}>Valor = salario mensual ÷ 30 × días hábiles que se pagan. Los días salen del saldo de vacaciones de cada persona. Por ley (Art. 189 CST), mientras el contrato está vigente se puede pagar en dinero hasta la mitad de las vacaciones, con acuerdo por escrito con el trabajador; al terminar el contrato se paga todo el saldo.</p>
      <Aviso>{error}</Aviso>
      <table className="tabla tabla-pagos">
        <thead><tr><th>Empleado</th><th className="num">Saldo</th><th className="num">Días a pagar</th><th className="num">Salario</th><th className="num">Valor</th><th>Observación</th><th /></tr></thead>
        <tbody>{calc.map((f, i) => (
          <tr key={i}>
            <td><select value={f.empleado_id} onChange={(e) => set(i, 'empleado_id', e.target.value)}><option value="">Selecciona…</option>
              {saldos.filter((s) => s.ID_Empleado === f.empleado_id || !filas.some((x) => x.empleado_id === s.ID_Empleado)).sort((a, b) => a.Nombre.localeCompare(b.Nombre, 'es'))
                .map((s) => <option key={s.ID_Empleado} value={s.ID_Empleado}>{s.Nombre} ({num(s.SaldoPendiente, 1)} días)</option>)}</select></td>
            <td className="num">{f.s ? num(f.s.SaldoPendiente, 1) : ''}</td>
            <td className="num"><input className={`num-in corto${f.s && f.diasN > f.s.SaldoPendiente ? ' mal' : ''}`} type="number" min="0" step="0.5" value={f.dias} onChange={(e) => set(i, 'dias', e.target.value)} /></td>
            <td className="num">{f.e ? pesos(f.salario) : ''}</td><td className="num"><b>{pesos(f.valor)}</b></td>
            <td><input className="obs" value={f.observacion} onChange={(e) => set(i, 'observacion', e.target.value)} placeholder="Ej. acuerdo firmado" /></td>
            <td>{filas.length > 1 && <button className="btn-mini" onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))}>×</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      {calc.some((f) => f.s && f.diasN > f.s.SaldoPendiente) && <Aviso tipo="warn">Hay personas con más días a pagar que su saldo pendiente.</Aviso>}
      {calc.some((f) => f.s && f.diasN > 0 && f.diasN <= f.s.SaldoPendiente && f.diasN > f.s.SaldoPendiente / 2) && <Aviso tipo="warn">Alguien recibiría en dinero más de la mitad de su saldo. Mientras el contrato esté vigente, la ley solo permite compensar hasta la mitad.</Aviso>}
      <button className="btn btn-sm btn-sec" onClick={() => setFilas((fs) => [...fs, { empleado_id: '', dias: '', observacion: '' }])}>+ Otra persona</button>
      <div className="pagos-pie">
        <span>Total <b>{pesos(total)}</b></span>
        <label>Fecha de pago <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
        <input placeholder="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} style={{ width: 200 }} />
        <button className="btn btn-sec" onClick={onClose}>Cancelar</button>
        <button className="btn btn-ok" disabled={guardando || !fecha} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar liquidación'}</button>
      </div>
    </Modal>
  )
}

// Salida a vacaciones (pago anticipado): salario ÷ 30 × días calendario del período, menos salud y pensión.
// El período queda registrado (sale del saldo en días hábiles) y la nómina quincenal descuenta esos días calendario.
function ModalVacSalida({ saldos, emps, festivos, onClose, onListo }) {
  const nueva = () => ({ empleado_id: '', desde: '', habiles: '15', hasta: '', observacion: '' })
  const [filas, setFilas] = useState([nueva()])
  const [fecha, setFecha] = useState(hoyCO())
  const [nota, setNota] = useState('')
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const sal = (id) => saldos.find((s) => s.ID_Empleado === id)
  const emp = (id) => emps.find((e) => e.ID_Empleado === id)
  const calc = filas.map((f) => {
    const e = emp(f.empleado_id), s = sal(f.empleado_id)
    const hasta = f.hasta || M.finVacaciones(f.desde, Number(f.habiles) || 0, festivos)
    const l = e && f.desde && hasta ? M.liquidarVacacionesDisfrutadas(e, f.desde, hasta, festivos) : null
    return { ...f, e, s, hastaCalc: hasta, l }
  })
  const total = calc.reduce((a, f) => a + (f.l?.neto || 0), 0)
  const set = (i, k, v) => setFilas((fs) => fs.map((f, j) => (j === i ? { ...f, [k]: v, ...(k === 'desde' || k === 'habiles' ? { hasta: '' } : {}) } : f)))
  const guardar = async () => {
    setError('')
    const ok = calc.filter((f) => f.e && f.l && f.l.calendario > 0)
    if (!ok.length) { setError('Elige al menos una persona con la fecha de salida y los días.'); return }
    if (new Set(ok.map((f) => f.empleado_id)).size !== ok.length) { setError('Hay una persona repetida.'); return }
    setGuardando(true)
    try {
      const id = await q(sb.rpc('guardar_liquidacion', { p_tipo: 'Vacaciones disfrutadas', p_periodo: fecha, p_fecha: fecha, p_nota: nota,
        p_filas: ok.map((f) => ({ empleado_id: f.empleado_id, nombre: f.e.Nombre, desde: f.desde, hasta: f.hastaCalc, dias: f.l.habiles, dias_descontados: f.l.calendario,
          salario: f.e.Salario, base: f.l.bruto, salud: f.l.salud, pension: f.l.pension, valor: f.l.neto, observacion: f.observacion })) }))
      onListo(id)
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }
  return (
    <Modal titulo="Liquidar salida a vacaciones (pago anticipado)" onClose={onClose} ancho={1100}>
      <p className="tenue" style={{ marginTop: 0 }}>Se paga al salir: salario ÷ 30 × <b>días calendario</b> del período (incluye sábados, domingos y festivos), menos salud y pensión (4 % + 4 %). Los <b>días hábiles</b> (lunes a viernes sin festivos) salen del saldo. La nómina quincenal descuenta esos mismos días calendario, para no pagarlos dos veces.</p>
      <Aviso>{error}</Aviso>
      <div className="tabla-cont"><table className="tabla tabla-pagos">
        <thead><tr><th>Empleado</th><th className="num">Saldo</th><th>Sale el</th><th className="num">Días hábiles</th><th>Último día</th><th className="num">Días pagados</th><th className="num">Bruto</th><th className="num">Salud + pensión</th><th className="num">Neto</th><th>Observación</th><th /></tr></thead>
        <tbody>{calc.map((f, i) => (
          <tr key={i}>
            <td><select value={f.empleado_id} onChange={(e) => set(i, 'empleado_id', e.target.value)}><option value="">Selecciona…</option>
              {saldos.filter((s) => s.ID_Empleado === f.empleado_id || !filas.some((x) => x.empleado_id === s.ID_Empleado)).sort((a, b) => a.Nombre.localeCompare(b.Nombre, 'es'))
                .map((s) => <option key={s.ID_Empleado} value={s.ID_Empleado}>{s.Nombre} ({num(s.SaldoPendiente, 1)} días)</option>)}</select></td>
            <td className="num">{f.s ? num(f.s.SaldoPendiente, 1) : ''}</td>
            <td><input type="date" value={f.desde} onChange={(e) => set(i, 'desde', e.target.value)} /></td>
            <td className="num"><input className={`num-in corto${f.s && f.l && f.l.habiles > f.s.SaldoPendiente ? ' mal' : ''}`} type="number" min="1" step="1" value={f.habiles} onChange={(e) => set(i, 'habiles', e.target.value)} /></td>
            <td><input type="date" value={f.hastaCalc || ''} min={f.desde} onChange={(e) => set(i, 'hasta', e.target.value)} title="Se calcula con los días hábiles; puedes cambiarlo" /></td>
            <td className="num">{f.l ? f.l.calendario : ''}</td>
            <td className="num">{f.l ? pesos(f.l.bruto) : ''}</td>
            <td className="num">{f.l ? '−' + pesos(f.l.salud + f.l.pension) : ''}</td>
            <td className="num"><b>{f.l ? pesos(f.l.neto) : ''}</b></td>
            <td><input className="obs" value={f.observacion} onChange={(e) => set(i, 'observacion', e.target.value)} placeholder="Opcional" /></td>
            <td>{filas.length > 1 && <button className="btn-mini" onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))}>×</button>}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {calc.some((f) => f.l && f.hasta && f.l.habiles !== Number(f.habiles)) && <p className="tenue pequeño">Con el último día que elegiste, los días hábiles del período son {calc.filter((f) => f.l && f.hasta).map((f) => `${f.e?.Nombre}: ${f.l.habiles}`).join(', ')}.</p>}
      {calc.some((f) => f.s && f.l && f.l.habiles > f.s.SaldoPendiente) && <Aviso tipo="warn">Hay personas con más días hábiles que su saldo pendiente.</Aviso>}
      <button className="btn btn-sm btn-sec" onClick={() => setFilas((fs) => [...fs, nueva()])}>+ Otra persona</button>
      <div className="pagos-pie">
        <span>Total a pagar <b>{pesos(total)}</b></span>
        <label>Fecha de pago <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
        <input placeholder="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} style={{ width: 200 }} />
        <button className="btn btn-sec" onClick={onClose}>Cancelar</button>
        <button className="btn btn-ok" disabled={guardando || !fecha} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar liquidación'}</button>
      </div>
    </Modal>
  )
}

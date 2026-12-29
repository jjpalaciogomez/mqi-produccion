import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Badge, Cargando, Modal } from '../../ui.jsx'
import * as M from '../../nomina/motor.js'
import { hoyCO, pesos, num, todas, opcionesQuincena, empleadosMotor, porId } from '../../nomina/datos.js'
import { descargarTabla } from '../../nomina/xlsx.js'
import { ModalBanco } from './HorasExtra.jsx'
import { useOrden } from '../../nomina/orden.jsx'

export default function Nomina({ config, empleados, soloLectura }) {
  const { cfg, festivos } = config
  const emps = useMemo(() => empleadosMotor(empleados), [empleados])
  const empPorId = useMemo(() => porId(emps), [emps])
  const [datos, setDatos] = useState(null)
  const [quincena, setQuincena] = useState(() => opcionesQuincena().actual)
  const [filas, setFilas] = useState([])
  const [sucio, setSucio] = useState(false)
  const [recalc, setRecalc] = useState(false)
  const [error, setError] = useState(''), [ok, setOk] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [banco, setBanco] = useState(null)
  const [editar, setEditar] = useState(null) // índice de la fila abierta en la ventana
  const { ordenar, th } = useOrden()

  const cargar = useCallback(async () => {
    try {
      const [nomina, programados, vacaciones, ausentismos] = await Promise.all([todas('nomina_quincenal'), todas('programados'), todas('vacaciones'), todas('ausentismos')])
      setDatos({ nomina, programados, vacaciones, ausentismos }); setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(() => { if (!sucio) cargar() }, ['nomina_quincenal', 'programados', 'vacaciones', 'ausentismos'])

  const qi = M.parsearQuincena(quincena)
  const opciones = useMemo(() => opcionesQuincena(datos ? [...new Set(datos.nomina.map((n) => n.quincena))] : []), [datos])
  const guardadas = useMemo(() => (datos ? Object.fromEntries(datos.nomina.filter((n) => n.quincena === quincena).map((n) => [n.empleado_id, n])) : {}), [datos, quincena])
  const yaExiste = Object.keys(guardadas).length > 0

  useEffect(() => {
    if (!datos || sucio || !qi) return
    let lista = M.empleadosParaNomina(emps, qi.inicio)
    emps.forEach((e) => { if (guardadas[e.ID_Empleado] && !lista.includes(e)) lista.push(e) })
    lista = lista.filter((e) => guardadas[e.ID_Empleado] || M.diasAntesIngreso(e.FechaIngreso, qi.inicio, qi.fin) < 15)
    lista.sort((a, b) => (a.Nombre || '').localeCompare(b.Nombre || '', 'es'))
    setFilas(lista.map((e) => {
      const g = guardadas[e.ID_Empleado]
      const s = M.sugeridosQuincena(e, qi.inicio, qi.fin, datos.ausentismos, datos.vacaciones, festivos)
      const usarGuardado = g && !recalc
      const prog = M.programadoActivo(e.ID_Empleado, datos.programados)
      const ent = usarGuardado ? { DiasTrabajados: Number(g.dias), Incapacidad: Number(g.incapacidad), DiasVacaciones: Number(g.dias_vacaciones), DiasLicencia: Number(g.dias_licencia), DiasVacAnticipadas: Number(g.dias_vac_anticipadas) || 0 } : s
      const lim = M.calcularNominaBase(e, ent, cfg, null, null) // mismos topes de la hoja (nunca más de 15 días en total)
      return {
        id: e.ID_Empleado, nombre: e.Nombre, sug: s, guardado: !!g,
        DiasTrabajados: lim.DiasTrabajados, Incapacidad: lim.Incapacidad, DiasVacaciones: lim.DiasVacaciones, DiasLicencia: lim.DiasLicencia, DiasVacAnticipadas: lim.DiasVacAnticipadas,
        OtrosAjuste: g ? Number(g.otros) : 0, Nota: g?.nota || '',
        // Una quincena ya guardada conserva el programado con que se liquidó (las cuotas ya avanzaron)
        programado: g ? { valor: Number(g.programado) || 0, concepto: g.programado_concepto || '', idsAplicables: [] } : prog,
        retirado: e.Estado === 'Inactivo' ? e.FechaRetiro || 'sin fecha' : '',
      }
    }))
  }, [datos, quincena, emps, guardadas, recalc, sucio, festivos, cfg, qi?.inicio])

  const aplicar = (i, cambios) => { setSucio(true); setOk(''); setFilas((fs) => fs.map((f, j) => (j === i ? { ...f, ...cambios, editado: true } : f))) }
  const calcular = (f) => {
    const emp = empPorId[f.id]
    const empQ = guardadas[f.id] && !sucio ? { ...emp, Salario: Number(guardadas[f.id].salario) } : emp
    return M.calcularNominaBase(empQ, f, cfg, f.programado, M.splitIncapacidadPorTipo(f.id, qi.inicio, qi.fin, datos.ausentismos, festivos))
  }
  const calcs = datos && qi ? filas.map(calcular) : []
  const tot = calcs.reduce((a, c) => { a.dev += c.TotalDevengado; a.desc += c.TotalDescuentos; a.neto += c.NetoPagar; return a }, { dev: 0, desc: 0, neto: 0 })

  const guardar = async () => {
    setError(''); setOk('')
    if (yaExiste && !window.confirm(`La quincena "${quincena}" ya está guardada. ¿Reemplazar los datos anteriores con lo que ves en pantalla?`)) return
    try {
      setGuardando(true)
      const payload = filas.map((f) => {
        const emp = empPorId[f.id]
        const c = M.calcularNominaBase(emp, f, cfg, f.programado, M.splitIncapacidadPorTipo(f.id, qi.inicio, qi.fin, datos.ausentismos, festivos))
        return { empleado_id: f.id, nombre: emp.Nombre, salario: emp.Salario, dias: c.DiasTrabajados, incapacidad: c.Incapacidad, otros: Number(f.OtrosAjuste) || 0,
          nota: f.Nota || null, basico: c.Basico, aux_transporte: c.AuxTransporte, devengado: c.TotalDevengado, ibc: c.IBC, salud: c.Salud, pension: c.Pension,
          descuentos: c.TotalDescuentos, neto: c.NetoPagar, subsidio_incapacidad: c.SubsidioIncapacidad, programado: c.Programado,
          programado_concepto: f.programado.concepto || null, dias_vacaciones: c.DiasVacaciones, dias_licencia: c.DiasLicencia, dias_vac_anticipadas: c.DiasVacAnticipadas,
          programados_ids: f.guardado ? [] : f.programado.idsAplicables }
      })
      const r = await q(sb.rpc('guardar_nomina', { p_quincena: quincena, p_q_inicio: qi.inicio, p_filas: payload }))
      if (r !== 'ok') throw new Error(r)
      setOk(`Quincena guardada: ${payload.length} personas.`)
      setSucio(false); setRecalc(false); await cargar()
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  const exportar = () => descargarTabla(`Nomina_${quincena}.xlsx`, ['ID', 'Nombre', 'Salario', 'Días', 'Incapacidad', 'Vacaciones', 'Licencia', 'Otros', 'Nota', 'Básico', 'Aux. transporte', 'Subsidio incap.', 'Programado', 'Devengado', 'IBC', 'Salud', 'Pensión', 'Descuentos', 'Neto'],
    filas.map((f, i) => { const c = calcs[i]; return [f.id, f.nombre, empPorId[f.id].Salario, c.DiasTrabajados, c.Incapacidad, c.DiasVacaciones, c.DiasLicencia, Number(f.OtrosAjuste) || 0, f.Nota, c.Basico, c.AuxTransporte, c.SubsidioIncapacidad, c.Programado, c.TotalDevengado, c.IBC, c.Salud, c.Pension, c.TotalDescuentos, c.NetoPagar] }))

  if (!datos) return error ? <Aviso>{error}</Aviso> : <Cargando />
  return (
    <div>
      <div className="barra-horas">
        <select value={quincena} onChange={(e) => { setSucio(false); setRecalc(false); setQuincena(e.target.value) }}>
          {opciones.lista.map((s) => <option key={s} value={s}>{s}{s === opciones.actual ? ' (actual)' : ''}</option>)}
        </select>
        {yaExiste ? <Badge tone="ok">Guardada</Badge> : <Badge tone="warn">Sin guardar</Badge>}
        {yaExiste && !soloLectura && <button className="btn btn-sec btn-sm" onClick={() => { setSucio(false); setRecalc(true) }} title="Vuelve a traer días de incapacidad, vacaciones, licencias y ausencias (conserva Otros y Nota)">Recalcular desde Ausentismos</button>}
        <button className="btn btn-sec btn-sm" onClick={exportar}>Exportar Excel</button>
        <button className="btn btn-sec btn-sm" disabled={!yaExiste} onClick={() => { try { setBanco(M.datosBancolombiaNomina(quincena, datos.nomina.filter((n) => n.quincena === quincena), empPorId, cfg, hoyCO())) } catch (e) { setError(e.message) } }}>Archivo Bancolombia</button>
        <span className="empuja pagos-total">{filas.length} personas · Neto <b>{pesos(tot.neto)}</b></span>
        {sucio && <Badge tone="warn">Cambios sin guardar</Badge>}
        {!soloLectura && <button className="btn btn-ok btn-sm" disabled={guardando} onClick={guardar}>{guardando ? 'Guardando…' : yaExiste ? 'Guardar cambios' : 'Guardar quincena'}</button>}
      </div>
      {soloLectura && <div className="aviso-consulta">Solo consulta y exportación: este usuario no puede editar ni guardar la nómina.</div>}
      <Aviso>{error}</Aviso>
      <Aviso tipo="ok">{ok}</Aviso>
      {recalc && <Aviso tipo="warn">Se recalcularon los días desde Ausentismos y Vacaciones. Revisa y guarda para que quede así.</Aviso>}
      <div className="tabla-cont">
        <table className={'tabla tabla-pagos tabla-compacta tabla-nomina' + (soloLectura ? '' : ' tabla-click')}>
          <colgroup><col className="c-nombre" /><col className="c-dia" /><col className="c-dia" /><col className="c-dia" /><col className="c-dia" /><col className="c-otros" /><col className="c-nota" />{Array.from({ length: 9 }, (_, i) => <col key={i} />)}</colgroup>
          <thead><tr>
            {th('nombre', 'Nombre · salario')}{th('DiasTrabajados', 'Días', { title: 'Días a remunerar (de 15)' })}{th('Incapacidad', 'Incap.', { title: 'Días de incapacidad' })}{th('DiasVacaciones', 'Vac.', { title: 'Días de vacaciones que se pagan en esta quincena' })}{th('DiasVacAnticipadas', 'Vac. pag.', { title: 'Días de vacaciones ya pagados por anticipado al salir (no se pagan en la quincena)' })}{th('DiasLicencia', 'Lic.', { title: 'Días de licencia remunerada (calamidad)' })}{th('OtrosAjuste', 'Otros (+/-)')}{th('Nota', 'Nota')}
            {[['Basico', 'Básico'], ['AuxTransporte', 'Aux. transp.'], ['SubsidioIncapacidad', 'Subsidio incap.'], ['Programado', <>Progra&shy;mado</>], ['TotalDevengado', <>Deven&shy;gado</>], ['Salud', 'Salud'], ['Pension', 'Pensión'], ['TotalDescuentos', <>Descuen&shy;tos</>], ['NetoPagar', 'Neto']].map(([k, t]) => th('c.' + k, t, { className: 'num' }))}
          </tr></thead>
          <tbody>
            {ordenar(filas.map((_, i) => i), (i, k) => (k.startsWith('c.') ? calcs[i][k.slice(2)] : k === 'nombre' || k === 'Nota' ? filas[i][k] : Number(filas[i][k]) || 0)).map((i) => {
              const f = filas[i], c = calcs[i], e = empPorId[f.id]
              const notas = [f.sug.DiasAntesIngreso && `ingresó: −${f.sug.DiasAntesIngreso} d`, f.sug.DiasDespuesRetiro && `retiro: −${f.sug.DiasDespuesRetiro} d`, f.sug.DiasNoRemunerados && `ausencias/permisos: −${f.sug.DiasNoRemunerados} d`, f.retirado && `retirado ${f.retirado}`, e.TipoContrato === 'Prestación de servicios' && 'prestación de servicios'].filter(Boolean)
              const m = (v) => (v ? num(Math.round(v), 0) : '')
              return (
                <tr key={f.id} onClick={() => !soloLectura && setEditar(i)} className={f.editado ? 'fila-editada' : ''} title={soloLectura ? '' : 'Clic para registrar novedades'}>
                  <td className="c-nombre-td"><b title={f.nombre}>{f.nombre}</b><div className="tenue">{pesos(e.Salario)}{notas.length > 0 && ' · ' + notas.join(' · ')}</div></td>
                  {['DiasTrabajados', 'Incapacidad', 'DiasVacaciones', 'DiasVacAnticipadas', 'DiasLicencia'].map((k) => <td key={k} className="num">{Number(f[k]) || (k === 'DiasTrabajados' ? 0 : '')}</td>)}
                  <td className="num">{Number(f.OtrosAjuste) ? m(f.OtrosAjuste) : ''}</td>
                  <td className="tenue celda-corta" title={f.Nota}>{f.Nota}</td>
                  <td className="num">{m(c.Basico)}</td><td className="num">{m(c.AuxTransporte)}</td><td className="num">{m(c.SubsidioIncapacidad)}</td>
                  <td className="num" title={f.programado.concepto}>{m(c.Programado)}</td>
                  <td className="num">{m(c.TotalDevengado)}</td><td className="num">{m(c.Salud)}</td><td className="num">{m(c.Pension)}</td>
                  <td className="num">{m(c.TotalDescuentos)}</td><td className="num"><b>{m(c.NetoPagar)}</b></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="pagos-pie">
        <span>{filas.length} personas · Devengado <b>{pesos(tot.dev)}</b> · Descuentos <b>{pesos(tot.desc)}</b> · Neto a pagar <b>{pesos(tot.neto)}</b></span>
      </div>
      <p className="ayuda-txt">Haz clic en una persona para registrar sus novedades (días, incapacidad, vacaciones, licencia, otros pagos o descuentos). Valores en pesos. Días + incapacidad + vacaciones + licencia no pueden pasar de 15. Al guardar por primera vez a una persona en la quincena se avanza una cuota de sus pagos programados.</p>
      {banco && <ModalBanco res={banco} tipo="NOMINA" onClose={() => setBanco(null)} />}
      {editar !== null && filas[editar] && <ModalNovedades f={filas[editar]} emp={empPorId[filas[editar].id]} calcular={calcular}
        onAplicar={(c) => { aplicar(editar, c); setEditar(null) }} onClose={() => setEditar(null)} />}
    </div>
  )
}

const CAMPOS_NOV = [['DiasTrabajados', 'Días a remunerar', 'De 15 días de la quincena'], ['Incapacidad', 'Días de incapacidad', ''], ['DiasVacaciones', 'Días de vacaciones', 'Se pagan en esta quincena'], ['DiasVacAnticipadas', 'Vacaciones ya pagadas', 'Pagadas por anticipado al salir: no se pagan en la quincena'], ['DiasLicencia', 'Días de licencia remunerada', 'Calamidad']]

function ModalNovedades({ f: inicial, emp, calcular, onAplicar, onClose }) {
  const [d, setD] = useState({ DiasTrabajados: inicial.DiasTrabajados, Incapacidad: inicial.Incapacidad, DiasVacaciones: inicial.DiasVacaciones, DiasLicencia: inicial.DiasLicencia, DiasVacAnticipadas: inicial.DiasVacAnticipadas || 0, OtrosAjuste: inicial.OtrosAjuste, Nota: inicial.Nota })
  const c = calcular({ ...inicial, ...d })
  const sumaDias = ['DiasTrabajados', 'Incapacidad', 'DiasVacaciones', 'DiasVacAnticipadas', 'DiasLicencia'].reduce((a, k) => a + (Number(d[k]) || 0), 0)
  const s = inicial.sug
  const aj = Number(d.OtrosAjuste) || 0, pg = Number(c.Programado) || 0, pc = inicial.programado.concepto ? ` (${inicial.programado.concepto})` : ''
  const dev = [['Básico', c.Basico], ['Auxilio de transporte', c.AuxTransporte], ['Subsidio de incapacidad', c.SubsidioIncapacidad], ['Otros pagos', aj > 0 ? aj : 0], ['Pago programado' + pc, pg > 0 ? pg : 0]]
  const des = [['Salud', c.Salud], ['Pensión', c.Pension], ['Otros descuentos', aj < 0 ? -aj : 0], ['Descuento programado' + pc, pg < 0 ? -pg : 0]]
  return (
    <Modal titulo={inicial.nombre} onClose={onClose} ancho={680}>
      <form onSubmit={(e) => { e.preventDefault(); onAplicar(d) }}>
        <p className="tenue" style={{ marginTop: 0 }}>Salario {pesos(emp.Salario)} · {emp.Area || 'sin área'}{emp.TipoContrato === 'Prestación de servicios' ? ' · prestación de servicios' : ''}
          {' '}· Sugerido por Ausentismos: {s.DiasTrabajados} días{s.Incapacidad ? `, ${s.Incapacidad} incap.` : ''}{s.DiasVacaciones ? `, ${s.DiasVacaciones} vac.` : ''}{s.DiasVacAnticipadas ? `, ${s.DiasVacAnticipadas} vac. ya pagadas` : ''}{s.DiasLicencia ? `, ${s.DiasLicencia} lic.` : ''}</p>
        <div className="fila-form">
          {CAMPOS_NOV.map(([k, t, ay]) => <label key={k} title={ay}>{t}<input type="number" min="0" max="15" step="0.5" value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} style={{ width: 110 }} /></label>)}
        </div>
        {sumaDias > 15 && <Aviso tipo="warn">Los días suman {sumaDias}; no pueden pasar de 15 (se ajustan al calcular).</Aviso>}
        <div className="fila-form">
          <label>Otros pagos (+) o descuentos (−)<input type="number" step="1000" value={d.OtrosAjuste} onChange={(e) => setD({ ...d, OtrosAjuste: e.target.value })} style={{ width: 160 }} /></label>
          <label className="crece">Nota (motivo)<input value={d.Nota} onChange={(e) => setD({ ...d, Nota: e.target.value })} /></label>
        </div>
        <table className="tabla tabla-resumen">
          <tbody>
            {dev.filter(([, v]) => v).map(([t, v]) => <tr key={t}><td>{t}</td><td className="num">{pesos(v)}</td></tr>)}
            <tr className="sub"><td><b>Total devengado</b></td><td className="num"><b>{pesos(c.TotalDevengado)}</b></td></tr>
            {des.filter(([, v]) => v).map(([t, v]) => <tr key={t}><td>{t}</td><td className="num">−{pesos(v)}</td></tr>)}
            <tr className="sub"><td><b>Neto a pagar</b></td><td className="num"><b>{pesos(c.NetoPagar)}</b></td></tr>
          </tbody>
        </table>
        <div className="acciones" style={{ marginTop: 14 }}>
          <button type="button" className="btn btn-sec" onClick={onClose}>Cancelar</button>
          <button className="btn btn-ok">Aplicar</button>
        </div>
        <p className="tenue pequeño">"Aplicar" deja el cambio en el cuadro; para que quede en firme usa "Guardar quincena" arriba.</p>
      </form>
    </Modal>
  )
}

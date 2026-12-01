// ----- Pagos · Prima de servicios -----
// Liquidación semestral aparte de la nómina: (salario + auxilio de transporte) × días ÷ 360.
// Se revisa y ajusta por persona, se guarda, y de ahí sale el archivo Bancolombia.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb, q } from '../../supabase.js'
import { useEnVivo } from '../../vivo.js'
import { Aviso, Cargando } from '../../ui.jsx'
import * as M from '../../nomina/motor.js'
import { todas, hoyCO, pesos, num, fechaCorta, empleadosMotor, porId } from '../../nomina/datos.js'
import { descargarTabla } from '../../nomina/xlsx.js'
import { HistorialLiquidaciones, DetalleLiquidacion, EstadoLiq } from './Liquidaciones.jsx'

const semestreDe = (iso) => `${iso.slice(0, 4)}-${Number(iso.slice(5, 7)) <= 6 ? 1 : 2}`
const opcionesSemestre = (guardados) => {
  const hoy = hoyCO(), y = Number(hoy.slice(0, 4))
  const set = new Set([...guardados, `${y}-1`, `${y}-2`, `${y - 1}-2`])
  return [...set].filter((s) => M.semestrePrima(s)).sort().reverse()
}

export default function Prima({ config, empleados, soloLectura }) {
  const { cfg, festivos } = config
  const emps = useMemo(() => empleadosMotor(empleados), [empleados])
  const empPorId = useMemo(() => porId(emps), [emps])
  const [datos, setDatos] = useState(null)
  const [semestre, setSemestre] = useState(() => semestreDe(hoyCO()))
  const [filas, setFilas] = useState(null)
  const [filasDe, setFilasDe] = useState(null) // semestre de la propuesta en pantalla (no se rehace con cada recarga en segundo plano)
  const [fecha, setFecha] = useState('')
  const [nota, setNota] = useState('')
  const [error, setError] = useState(''), [ok, setOk] = useState('')
  const [guardando, setGuardando] = useState(false)
  const [verDetalle, setVerDetalle] = useState(false)

  const cargar = useCallback(async () => {
    try {
      const [aus, liqs] = await Promise.all([todas('ausentismos'), q(sb.from('liquidaciones').select('*').eq('tipo', 'Prima').order('creado', { ascending: false }))])
      const det = liqs.length ? await q(sb.from('liquidaciones_detalle').select('*').in('liquidacion_id', liqs.map((l) => l.id)).order('nombre')) : []
      setDatos({ aus, liqs, det }); setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])
  useEnVivo(cargar, ['liquidaciones', 'ausentismos'])

  const sem = M.semestrePrima(semestre)
  const vigente = datos?.liqs.find((l) => l.periodo === semestre && l.estado !== 'Anulada')
  // Propuesta del semestre: se arma al entrar o al cambiar de semestre (o con «Recalcular»), nunca en las recargas
  // automáticas, para no borrar lo que se desmarcó o ajustó a mano
  const proponer = () => {
    setFilas(M.calcularPrima(emps, sem, datos.aus, cfg, festivos).map((f) => ({ ...f, incluir: f.dias > 0, observacion: '' })))
    setFecha(sem.limitePago < hoyCO() ? hoyCO() : sem.limitePago)
    setNota(''); setFilasDe(semestre)
  }
  useEffect(() => {
    if (!datos || !sem || vigente || filasDe === semestre) return
    proponer()
  }, [datos, semestre, vigente, filasDe]) // eslint-disable-line react-hooks/exhaustive-deps
  // Al guardar o anular la prima del semestre, la próxima propuesta se arma de nuevo
  useEffect(() => { setFilasDe(null) }, [vigente?.id])

  if (!datos) return error ? <Aviso>{error}</Aviso> : <Cargando />
  const set = (i, k, v) => setFilas((fs) => fs.map((f, j) => {
    if (j !== i) return f
    const g = { ...f, [k]: v }
    g.base = (Number(g.salario) || 0) + (Number(g.aux_transporte) || 0)
    g.valor = M.valorPrima(g)
    return g
  }))
  const incluidas = (filas || []).filter((f) => f.incluir && f.valor > 0)
  const total = incluidas.reduce((a, f) => a + f.valor, 0)
  const guardar = async () => {
    setError(''); setOk('')
    if (!incluidas.length) { setError('No hay personas con prima para liquidar.'); return }
    if (!window.confirm(`¿Guardar la liquidación de prima del ${sem.nombre}: ${incluidas.length} personas por ${pesos(total)}?`)) return
    setGuardando(true)
    try {
      const id = await q(sb.rpc('guardar_liquidacion', { p_tipo: 'Prima', p_periodo: semestre, p_fecha: fecha, p_nota: nota,
        p_filas: incluidas.map((f) => ({ empleado_id: f.empleado_id, nombre: f.nombre, desde: f.desde, hasta: f.hasta, dias: Number(f.dias), dias_descontados: Number(f.dias_descontados),
          salario: Number(f.salario), aux_transporte: Number(f.aux_transporte), base: f.base, valor: f.valor, observacion: f.observacion })) }))
      setOk(`Prima del ${sem.nombre} guardada (${id}). Desde el detalle descargas el archivo Bancolombia.`); await cargar()
    } catch (e) { setError(e.message) } finally { setGuardando(false) }
  }

  return (
    <div>
      <Aviso>{error}</Aviso><Aviso tipo="ok">{ok}</Aviso>
      <div className="barra-horas">
        <label>Semestre <select value={semestre} onChange={(e) => { setSemestre(e.target.value); setOk(''); setError('') }}>
          {opcionesSemestre(datos.liqs.map((l) => l.periodo)).map((s) => <option key={s} value={s}>{M.semestrePrima(s).nombre}</option>)}
        </select></label>
        {sem && <span className="tenue">{fechaCorta(sem.inicio)} a {fechaCorta(sem.fin)} · plazo de pago: {fechaCorta(sem.limitePago)}</span>}
      </div>

      {vigente ? (
        <div className="tarjeta" style={{ padding: 16 }}>
          <p style={{ margin: 0 }}>La prima del <b>{sem.nombre}</b> ya está liquidada: <b>{vigente.id}</b> · {datos.det.filter((d) => d.liquidacion_id === vigente.id).length} personas · <b>{pesos(vigente.total)}</b> · pago {fechaCorta(vigente.fecha_pago)} <EstadoLiq e={vigente.estado} /></p>
          <div className="pagos-pie" style={{ justifyContent: 'flex-start' }}><button className="btn" onClick={() => setVerDetalle(true)}>Ver detalle, archivo Bancolombia o anular</button></div>
          {verDetalle && <DetalleLiquidacion liq={vigente} filas={datos.det.filter((d) => d.liquidacion_id === vigente.id)} empPorId={empPorId} cfg={cfg}
            soloLectura={soloLectura} recargar={cargar} onClose={() => setVerDetalle(false)} />}
        </div>
      ) : filas && (
        <>
          <div className="tabla-cont"><table className="tabla tabla-pagos">
            <thead><tr><th>Liquidar</th><th>Empleado</th><th>Desde</th><th>Hasta</th><th className="num" title="Licencias y ausencias no remuneradas (Ausentismos)">Días desc.</th><th className="num">Días</th>
              <th className="num">Salario</th><th className="num">Aux. transporte</th><th className="num">Base</th><th className="num">Prima</th><th>Observación</th></tr></thead>
            <tbody>{filas.map((f, i) => (
              <tr key={f.empleado_id} className={f.incluir ? '' : 'omitida'}>
                <td className="centrado"><input type="checkbox" checked={f.incluir} disabled={soloLectura} onChange={(e) => set(i, 'incluir', e.target.checked)} /></td>
                <td><b>{f.nombre}</b>{f.retirado && <span className="tenue pequeño"> · retirado</span>}<div className="tenue pequeño">{f.area}</div></td>
                <td>{fechaCorta(f.desde)}</td><td>{fechaCorta(f.hasta)}</td><td className="num">{num(f.dias_descontados)}</td>
                <td className="num"><input className="num-in corto" type="number" min="0" max="180" value={f.dias} disabled={soloLectura} onChange={(e) => set(i, 'dias', e.target.value)} /></td>
                <td className="num"><input className="num-in" type="number" min="0" step="1000" value={f.salario} disabled={soloLectura} onChange={(e) => set(i, 'salario', e.target.value)} style={{ width: 110 }} /></td>
                <td className="num"><input className="num-in" type="number" min="0" step="1000" value={f.aux_transporte} disabled={soloLectura} onChange={(e) => set(i, 'aux_transporte', e.target.value)} /></td>
                <td className="num">{pesos(f.base)}</td><td className="num"><b>{pesos(f.valor)}</b></td>
                <td><input className="obs" value={f.observacion} disabled={soloLectura} onChange={(e) => set(i, 'observacion', e.target.value)} /></td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="pagos-pie">
            <span><b>{incluidas.length}</b> personas · total <b>{pesos(total)}</b></span>
            {!soloLectura && <button className="btn btn-sec" title="Vuelve a calcular con los empleados y ausentismos actuales; se pierden los ajustes hechos a mano"
              onClick={() => { if (window.confirm('¿Recalcular la propuesta? Se pierden los cambios hechos a mano.')) proponer() }}>Recalcular</button>}
            <button className="btn btn-sec" onClick={() => descargarTabla(`Prima_${semestre}_borrador.xlsx`, ['ID', 'Nombre', 'Desde', 'Hasta', 'Días descontados', 'Días', 'Salario', 'Auxilio transporte', 'Base', 'Prima'],
              incluidas.map((f) => [f.empleado_id, f.nombre, f.desde, f.hasta, f.dias_descontados, Number(f.dias), Number(f.salario), Number(f.aux_transporte), f.base, f.valor]))}>Exportar Excel</button>
            {!soloLectura && <>
              <label>Fecha de pago <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
              <input placeholder="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} style={{ width: 200 }} />
              <button className="btn btn-ok" disabled={guardando || !fecha} onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar liquidación'}</button>
            </>}
          </div>
        </>
      )}
      <p className="ayuda-txt">Prima = (salario mensual + auxilio de transporte) × días ÷ 360. Base acordada: salario + auxilio, sin horas extra ni recargos. El auxilio solo se suma a quien lo recibe (salario hasta {num(cfg.topeAuxTransporteSMLV)} SMLV). Días: desde el ingreso o el inicio del semestre hasta su fin o el retiro, en meses de 30 días, menos las ausencias no remuneradas registradas en Ausentismos (permisos y ausentismos sin justa causa). No se liquida a contratos de prestación de servicios. Puedes ajustar días, salario o auxilio de cada persona antes de guardar.</p>
      <HistorialLiquidaciones titulo="Primas liquidadas" liqs={datos.liqs} detalle={datos.det} empPorId={empPorId} cfg={cfg} soloLectura={soloLectura} recargar={cargar} />
    </div>
  )
}

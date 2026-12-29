// ----- Liquidaciones aparte de la nómina: Prima de servicios y Vacaciones en dinero -----
// Historial, detalle por persona, archivo Bancolombia, marcar pagada y anular.
import { useState } from 'react'
import { sb, q } from '../../supabase.js'
import { Aviso, Badge, Modal } from '../../ui.jsx'
import * as M from '../../nomina/motor.js'
import { pesos, num, fechaCorta, hoyCO } from '../../nomina/datos.js'
import { descargarTabla } from '../../nomina/xlsx.js'
import { ModalBanco } from './HorasExtra.jsx'

const TONO = { Liquidada: 'warn', Pagada: 'ok', Anulada: 'muted' }
export const EstadoLiq = ({ e }) => <Badge tone={TONO[e] || 'muted'}>{e}</Badge>
export const nombrePeriodo = (l) => (l.tipo === 'Prima' ? `Prima ${M.semestrePrima(l.periodo)?.nombre || l.periodo}`
  : l.tipo === 'Vacaciones disfrutadas' ? `Vacaciones (pago al salir) · ${fechaCorta(l.fecha_pago)}` : `Vacaciones en dinero · ${fechaCorta(l.fecha_pago)}`)

// Lista de liquidaciones de un tipo
export function HistorialLiquidaciones({ liqs, detalle, empPorId, cfg, soloLectura, recargar, titulo }) {
  const [abierta, setAbierta] = useState(null)
  if (!liqs.length) return null
  return (
    <div style={{ marginTop: 18 }}>
      <h3>{titulo}</h3>
      <div className="tabla-cont"><table className="tabla tabla-pagos tabla-click">
        <thead><tr><th>N.º</th><th>Periodo</th><th>Fecha de pago</th><th className="num">Personas</th><th className="num">Total</th><th>Estado</th><th>Nota</th></tr></thead>
        <tbody>{liqs.map((l) => (
          <tr key={l.id} onClick={() => setAbierta(l.id)} className={l.estado === 'Anulada' ? 'omitida' : ''}>
            <td><b>{l.id}</b></td><td>{nombrePeriodo(l)}</td><td>{fechaCorta(l.fecha_pago)}</td>
            <td className="num">{detalle.filter((d) => d.liquidacion_id === l.id).length}</td><td className="num"><b>{pesos(l.total)}</b></td>
            <td><EstadoLiq e={l.estado} /></td><td className="tenue">{l.estado === 'Anulada' ? `Anulada: ${l.motivo_anulacion || ''}` : l.nota}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {abierta && <DetalleLiquidacion liq={liqs.find((l) => l.id === abierta)} filas={detalle.filter((d) => d.liquidacion_id === abierta)}
        empPorId={empPorId} cfg={cfg} soloLectura={soloLectura} recargar={recargar} onClose={() => setAbierta(null)} />}
    </div>
  )
}

export function DetalleLiquidacion({ liq, filas, empPorId, cfg, soloLectura, recargar, onClose }) {
  const [error, setError] = useState('')
  const [banco, setBanco] = useState(null)
  const [anulando, setAnulando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const esPrima = liq.tipo === 'Prima'
  const esDisf = liq.tipo === 'Vacaciones disfrutadas'
  const accion = async (fn) => { setError(''); try { await fn(); recargar() } catch (e) { setError(e.message) } }
  const excel = () => esDisf ? descargarTabla(`${liq.id}_Vacaciones.xlsx`, ['ID', 'Nombre', 'Desde', 'Hasta', 'Días hábiles', 'Días calendario pagados', 'Salario', 'Bruto', 'Salud', 'Pensión', 'Neto', 'Observación'],
    filas.map((f) => [f.empleado_id, f.nombre, f.desde, f.hasta, Number(f.dias), Number(f.dias_descontados), Number(f.salario), Number(f.base), Number(f.salud), Number(f.pension), Number(f.valor), f.observacion || '']))
    : descargarTabla(`${liq.id}_${esPrima ? 'Prima_' + liq.periodo : 'Vacaciones_dinero'}.xlsx`,
    esPrima ? ['ID', 'Nombre', 'Desde', 'Hasta', 'Días descontados', 'Días', 'Salario', 'Auxilio transporte', 'Base', 'Prima', 'Observación']
      : ['ID', 'Nombre', 'Días hábiles compensados', 'Salario', 'Valor', 'Observación'],
    filas.map((f) => (esPrima ? [f.empleado_id, f.nombre, f.desde, f.hasta, Number(f.dias_descontados), Number(f.dias), Number(f.salario), Number(f.aux_transporte), Number(f.base), Number(f.valor), f.observacion || '']
      : [f.empleado_id, f.nombre, Number(f.dias), Number(f.salario), Number(f.valor), f.observacion || ''])))
  return (
    <Modal titulo={`${liq.id} · ${nombrePeriodo(liq)}`} onClose={onClose} ancho={980}>
      <Aviso>{error}</Aviso>
      <p><EstadoLiq e={liq.estado} /> · Fecha de pago <b>{fechaCorta(liq.fecha_pago)}</b> · Total <b>{pesos(liq.total)}</b>{liq.nota && <span className="tenue"> · {liq.nota}</span>}</p>
      {liq.estado === 'Anulada' && <Aviso tipo="warn">Anulada: {liq.motivo_anulacion}{esDisf ? ' Los días volvieron al saldo de vacaciones y la nómina vuelve a pagar esos días.' : !esPrima && ' Los días compensados volvieron al saldo de vacaciones.'}</Aviso>}
      {esDisf ? (
        <div className="tabla-cont" style={{ maxHeight: 420 }}><table className="tabla tabla-pagos">
          <thead><tr><th>Empleado</th><th>Desde</th><th>Hasta</th><th className="num">Días hábiles</th><th className="num" title="Días calendario pagados (la nómina los descuenta)">Días pagados</th><th className="num">Salario</th><th className="num">Bruto</th><th className="num">Salud</th><th className="num">Pensión</th><th className="num">Neto</th><th>Observación</th></tr></thead>
          <tbody>{filas.map((f) => (
            <tr key={f.id}><td><b>{f.nombre}</b></td><td>{fechaCorta(f.desde)}</td><td>{fechaCorta(f.hasta)}</td><td className="num">{num(f.dias)}</td><td className="num">{num(f.dias_descontados)}</td>
              <td className="num">{pesos(f.salario)}</td><td className="num">{pesos(f.base)}</td><td className="num">−{pesos(f.salud)}</td><td className="num">−{pesos(f.pension)}</td>
              <td className="num"><b>{pesos(f.valor)}</b></td><td className="tenue">{f.observacion}</td></tr>
          ))}</tbody>
        </table></div>
      ) : (
      <div className="tabla-cont" style={{ maxHeight: 420 }}><table className="tabla tabla-pagos">
          <thead><tr><th>Empleado</th>{esPrima && <><th>Desde</th><th>Hasta</th><th className="num">Días desc.</th></>}<th className="num">{esPrima ? 'Días' : 'Días hábiles'}</th>
            <th className="num">Salario</th>{esPrima && <><th className="num">Aux. transporte</th><th className="num">Base</th></>}<th className="num">Valor</th><th>Observación</th></tr></thead>
          <tbody>{filas.map((f) => (
            <tr key={f.id}><td><b>{f.nombre}</b></td>
              {esPrima && <><td>{fechaCorta(f.desde)}</td><td>{fechaCorta(f.hasta)}</td><td className="num">{num(f.dias_descontados)}</td></>}
              <td className="num">{num(f.dias)}</td><td className="num">{pesos(f.salario)}</td>
              {esPrima && <><td className="num">{pesos(f.aux_transporte)}</td><td className="num">{pesos(f.base)}</td></>}
              <td className="num"><b>{pesos(f.valor)}</b></td><td className="tenue">{f.observacion}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {anulando ? (
        <div style={{ marginTop: 12 }}>
          <label>Motivo de la anulación<input value={motivo} onChange={(e) => setMotivo(e.target.value)} style={{ width: '100%' }} autoFocus /></label>
          <div className="pagos-pie">
            <button className="btn btn-sec" onClick={() => setAnulando(false)}>Cancelar</button>
            <button className="btn btn-sec peligro-txt" disabled={!motivo.trim()} onClick={() => accion(async () => { await q(sb.rpc('anular_liquidacion', { p_id: liq.id, p_motivo: motivo })); onClose() })}>Anular liquidación</button>
          </div>
        </div>
      ) : (
        <div className="pagos-pie">
          <button className="btn btn-sec" onClick={excel}>Exportar Excel</button>
          {liq.estado !== 'Anulada' && <button className="btn btn-sec" onClick={() => { setError(''); try { setBanco(M.datosBancolombiaLiquidacion(liq, filas, empPorId, cfg, hoyCO())) } catch (e) { setError(e.message) } }}>Archivo Bancolombia</button>}
          {!soloLectura && liq.estado === 'Liquidada' && <button className="btn btn-ok" onClick={() => accion(() => q(sb.rpc('marcar_liquidacion_pagada', { p_id: liq.id, p_pagada: true })))}>Marcar como pagada</button>}
          {!soloLectura && liq.estado === 'Pagada' && <button className="btn btn-sec" onClick={() => accion(() => q(sb.rpc('marcar_liquidacion_pagada', { p_id: liq.id, p_pagada: false })))}>Quitar «pagada»</button>}
          {!soloLectura && liq.estado !== 'Anulada' && <button className="btn btn-sec peligro-txt" onClick={() => setAnulando(true)}>Anular</button>}
        </div>
      )}
      {banco && <ModalBanco res={banco} tipo={esPrima ? 'PRIMA' : 'VACACIONES'} onClose={() => setBanco(null)} />}
    </Modal>
  )
}

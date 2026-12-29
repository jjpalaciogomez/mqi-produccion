import { useCallback, useEffect, useMemo, useState } from 'react'
import { Aviso, Cargando } from '../../ui.jsx'
import * as M from '../../nomina/motor.js'
import { todas, empleadosMotor, porId, hoyCO, fechaCorta } from '../../nomina/datos.js'
import { zipArchivos } from '../../nomina/xlsx.js'

// ---------- Colillas de pago ----------
// Comprobante de pago por empleado, solo cuando se pide: se escoge el tipo (nómina, horas extra o ambas),
// el periodo y la persona, y se descarga como imagen PNG. No se guarda nada en la nube.
const EMPRESA = 'MÁS QUE IMPRESOS S.A.S.'
const NOMBRE_HE = { HED: 'Extra diurna', HEN: 'Extra nocturna', RN: 'Recargo nocturno', HDF: 'Dominical/festiva diurna', HNDF: 'Dominical/festiva nocturna', HEDF: 'Extra dominical/festiva diurna', HENF: 'Extra dominical/festiva nocturna' }
const $ = (v) => '$ ' + Math.round(Number(v) || 0).toLocaleString('es-CO')
const h2 = (v) => String(Math.round((Number(v) || 0) * 100) / 100).replace('.', ',')
const finSemana = (inicio) => M.fechaISOMasDias(inicio, 6)
const dias = (n) => h2(n) + (Number(n) === 1 ? ' día' : ' días')

export default function Colillas({ empleados, config }) {
  const emps = useMemo(() => empleadosMotor(empleados), [empleados])
  const empPorId = useMemo(() => porId(emps), [emps])
  const { cfg, festivos } = config
  const [datos, setDatos] = useState(null)
  const [error, setError] = useState('')
  const [tipo, setTipo] = useState('ambas')
  const [quincena, setQuincena] = useState('')
  const [semana, setSemana] = useState('')
  const [empId, setEmpId] = useState('')
  const [img, setImg] = useState(null)
  const [ocupado, setOcupado] = useState(false)

  const cargar = useCallback(async () => {
    try {
      const [nomina, he, jornadas] = await Promise.all([todas('nomina_quincenal'), todas('nomina_horas_extra'), todas('jornadas').catch(() => [])])
      setDatos({ nomina, he, jornadas }); setError('')
    } catch (e) { setError(e.message) }
  }, [])
  useEffect(() => { cargar() }, [cargar])

  const quincenas = useMemo(() => (datos ? [...new Set(datos.nomina.map((n) => n.quincena))].sort((a, b) => (M.parsearQuincena(b)?.inicio || '').localeCompare(M.parsearQuincena(a)?.inicio || '')) : []), [datos])
  const semanas = useMemo(() => (datos ? [...new Set(datos.he.map((r) => r.semana))].sort((a, b) => M.semanaInicioDeLabel(b).localeCompare(M.semanaInicioDeLabel(a))) : []), [datos])
  useEffect(() => { if (!quincena && quincenas.length) setQuincena(quincenas[0]) }, [quincenas, quincena])
  useEffect(() => { if (!semana && semanas.length) setSemana(semanas[0]) }, [semanas, semana])
  const cadena = useMemo(() => (datos ? M.calcularCadenaDescuentosHE(datos.jornadas, datos.he, empPorId, cfg, festivos) : null), [datos, empPorId, cfg, festivos])

  // Semanas de horas extra que entran: en "ambas", las que terminan dentro de la quincena
  const q = M.parsearQuincena(quincena)
  const semanasPeriodo = useMemo(() => {
    if (!datos) return []
    if (tipo === 'he') return semana ? [semana] : []
    if (tipo === 'nomina' || !q) return []
    return semanas.filter((s) => { const f = finSemana(M.semanaInicioDeLabel(s)); return f >= q.inicio && f <= q.fin }).reverse()
  }, [datos, tipo, semana, semanas, q])
  const conNomina = tipo !== 'he'

  // Personas con algo que pagar en el periodo
  const personas = useMemo(() => {
    if (!datos) return []
    const ids = new Set()
    if (conNomina) datos.nomina.filter((n) => n.quincena === quincena).forEach((n) => ids.add(n.empleado_id))
    datos.he.filter((r) => semanasPeriodo.includes(r.semana)).forEach((r) => ids.add(r.empleado_id))
    return [...ids].map((id) => empPorId[id] || { ID_Empleado: id, Nombre: id }).sort((a, b) => a.Nombre.localeCompare(b.Nombre, 'es'))
  }, [datos, conNomina, quincena, semanasPeriodo, empPorId])
  useEffect(() => { if (empId && !personas.some((p) => p.ID_Empleado === empId)) setEmpId('') }, [personas, empId])

  const datosColilla = useCallback((id) => {
    const emp = empPorId[id] || { ID_Empleado: id, Nombre: id }
    const nb = conNomina ? datos.nomina.find((n) => n.quincena === quincena && n.empleado_id === id) : null
    const he = semanasPeriodo.map((s) => {
      const filas = datos.he.filter((r) => r.semana === s && r.empleado_id === id)
      if (!filas.length) return null
      const inicio = M.semanaInicioDeLabel(s)
      const horas = {}, valores = {}
      M.CATEGORIAS.forEach((c) => { horas[c] = filas.reduce((a, r) => a + (Number(r[c.toLowerCase()]) || 0), 0); valores[c] = filas.reduce((a, r) => a + (Number(r['v_' + c.toLowerCase()]) || 0), 0) })
      const bruto = filas.reduce((a, r) => a + (Number(r.total) || 0), 0)
      const c = cadena?.porEmpleado[id]?.[inicio]
      return { semana: s, horas, valores, bruto, descHoras: c ? c.AplicadoTotal : 0, descValor: c ? c.ValorDescuento : 0, neto: c ? c.Neto : bruto, saldo: c ? c.SaldoFinal : 0 }
    }).filter(Boolean)
    const periodo = tipo === 'he' ? 'Horas extra · ' + semana : (tipo === 'nomina' ? 'Nómina · ' : 'Nómina y horas extra · ') + quincena
    return { emp, nb, he, periodo, nit: cfg.nitPagador }
  }, [datos, conNomina, quincena, semanasPeriodo, tipo, semana, cadena, empPorId, cfg])

  const nombreArchivo = (d) => `Colilla ${d.emp.Nombre} - ${tipo === 'he' ? semana : quincena}.png`.replace(/[\\/:*?"<>|]/g, '')
  const ver = async () => {
    setError('')
    try { const d = datosColilla(empId); const canvas = await dibujarColilla(d); setImg({ url: canvas.toDataURL('image/png'), nombre: nombreArchivo(d) }) } catch (e) { setError(e.message) }
  }
  useEffect(() => { setImg(null) }, [empId, tipo, quincena, semana])
  const bajar = (url, nombre) => { const a = document.createElement('a'); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove() }
  const bajarTodas = async () => {
    setError(''); setOcupado(true)
    try {
      const archivos = []
      for (const p of personas) {
        const d = datosColilla(p.ID_Empleado)
        const canvas = await dibujarColilla(d)
        const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/png'))
        archivos.push({ nombre: nombreArchivo(d), datos: new Uint8Array(await blob.arrayBuffer()) })
      }
      const url = URL.createObjectURL(zipArchivos(archivos, 'application/zip'))
      bajar(url, `Colillas - ${tipo === 'he' ? semana : quincena}.zip`.replace(/[\\/:*?"<>|]/g, ''))
      setTimeout(() => URL.revokeObjectURL(url), 3000)
    } catch (e) { setError(e.message) } finally { setOcupado(false) }
  }

  if (!datos) return error ? <Aviso>{error}</Aviso> : <Cargando />
  return (
    <div>
      <p className="tenue pequeño" style={{ marginTop: 0 }}>Genera el comprobante de pago de una persona cuando lo pida. Se descarga como imagen y no se guarda en ninguna parte.</p>
      <div className="barra-horas" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="segmentado">{[['nomina', 'Nómina'], ['he', 'Horas extra'], ['ambas', 'Ambas']].map(([v, t]) => <button key={v} className={tipo === v ? 'sel' : ''} onClick={() => setTipo(v)}>{t}</button>)}</div>
        {tipo !== 'he'
          ? <select value={quincena} onChange={(e) => setQuincena(e.target.value)}>{quincenas.map((x) => <option key={x}>{x}</option>)}</select>
          : <select value={semana} onChange={(e) => setSemana(e.target.value)}>{semanas.map((x) => <option key={x}>{x}</option>)}</select>}
        <select value={empId} onChange={(e) => setEmpId(e.target.value)}><option value="">— Escoge la persona —</option>{personas.map((p) => <option key={p.ID_Empleado} value={p.ID_Empleado}>{p.Nombre}</option>)}</select>
        <button className="btn btn-sm" disabled={!empId} onClick={ver}>Ver colilla</button>
        {personas.length > 1 && <button className="btn btn-sec btn-sm" disabled={ocupado} onClick={bajarTodas}>{ocupado ? 'Generando…' : `Descargar las de todos (${personas.length}, .zip)`}</button>}
      </div>
      {tipo === 'ambas' && <p className="tenue pequeño">Horas extra incluidas: {semanasPeriodo.length ? semanasPeriodo.join(' · ') : 'ninguna semana termina dentro de esta quincena'}.</p>}
      <Aviso>{error}</Aviso>
      {!personas.length && <div className="vacio">No hay pagos guardados de ese tipo en el periodo escogido.</div>}
      {img && <div className="colilla-prev">
        <button className="btn btn-ok btn-sm" onClick={() => bajar(img.url, img.nombre)}>⬇ Descargar imagen</button>
        <img src={img.url} alt="Colilla de pago" />
      </div>}
    </div>
  )
}

// ---------- Dibujo de la colilla (canvas → PNG) ----------
const cargarImg = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src })
async function dibujarColilla(d) {
  const W = 1000, P = 48, escala = 2
  const filas = []   // bloques a dibujar: calcula el alto antes de pintar
  const { emp, nb, he } = d
  if (nb) {
    const dev = [['Salario básico (' + dias((Number(nb.dias) || 0) + (Number(nb.dias_vacaciones) || 0) + (Number(nb.dias_licencia) || 0)) + ')', nb.basico],
      ['Auxilio de transporte', nb.aux_transporte], ['Incapacidad (' + dias(nb.incapacidad) + ')', nb.subsidio_incapacidad]]
    if (Number(nb.otros) > 0) dev.push(['Otros devengos' + (nb.nota ? ' · ' + nb.nota : ''), nb.otros])
    if (Number(nb.programado) > 0) dev.push([nb.programado_concepto || 'Pago programado', nb.programado])
    const ded = [['Salud (4 %)', nb.salud], ['Pensión (4 %)', nb.pension]]
    if (Number(nb.otros) < 0) ded.push(['Otros descuentos' + (nb.nota ? ' · ' + nb.nota : ''), -nb.otros])
    if (Number(nb.programado) < 0) ded.push([nb.programado_concepto || 'Descuento programado', -nb.programado])
    filas.push({ t: 'titulo', txt: 'NÓMINA · ' + (d.periodo.split(' · ')[1] || '') })
    const ds = []
    if (Number(nb.dias)) ds.push(h2(nb.dias) + ' trabajados')
    if (Number(nb.dias_vacaciones)) ds.push(h2(nb.dias_vacaciones) + ' de vacaciones')
    if (Number(nb.dias_vac_anticipadas)) ds.push(h2(nb.dias_vac_anticipadas) + ' de vacaciones ya pagadas al salir')
    if (Number(nb.dias_licencia)) ds.push(h2(nb.dias_licencia) + ' de licencia remunerada')
    if (Number(nb.incapacidad)) ds.push(h2(nb.incapacidad) + ' de incapacidad')
    if (ds.length) filas.push({ t: 'nota', txt: 'Días: ' + ds.join(' · ') })
    filas.push({ t: 'dos', izq: ['Devengados', dev.filter(([, v]) => Number(v))], der: ['Deducciones', ded.filter(([, v]) => Number(v))] })
    filas.push({ t: 'total', txt: 'Neto nómina', v: nb.neto })
  }
  he.forEach((x) => {
    filas.push({ t: 'titulo', txt: 'HORAS EXTRA · ' + x.semana })
    const ls = M.CATEGORIAS.filter((c) => x.horas[c] || x.valores[c]).map((c) => [NOMBRE_HE[c] + ' · ' + h2(x.horas[c]) + ' h', x.valores[c]])
    const ded = x.descValor ? [['Tiempo a devolver (' + h2(x.descHoras) + ' h)', x.descValor]] : []
    filas.push({ t: 'dos', izq: ['Horas', ls], der: ['Descuentos', ded] })
    if (x.saldo > 0) filas.push({ t: 'nota', txt: `Quedan ${h2(x.saldo)} h por devolver, que se descontarán de las próximas horas extra.` })
    filas.push({ t: 'total', txt: 'Neto horas extra', v: x.neto })
  })
  const totalPagar = (nb ? Number(nb.neto) || 0 : 0) + he.reduce((a, x) => a + x.neto, 0)
  const alto = (f) => (f.t === 'titulo' ? 54 : f.t === 'nota' ? 30 : f.t === 'total' ? 50 : 40 + 30 * Math.max(1, f.izq[1].length, f.der[1].length))
  const H = 250 + filas.reduce((a, f) => a + alto(f), 0) + 120

  const cv = document.createElement('canvas'); cv.width = W * escala; cv.height = H * escala
  const g = cv.getContext('2d'); g.scale(escala, escala)
  const tinta = '#111827', suave = '#6b7280', linea = '#d1d5db', acento = '#1f2937'
  const fuente = (px, peso = 400) => { g.font = `${peso} ${px}px "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif` }
  const texto = (t, x, y, { px = 15, peso = 400, color = tinta, alin = 'left' } = {}) => { fuente(px, peso); g.fillStyle = color; g.textAlign = alin; g.fillText(String(t ?? ''), x, y) }
  const recorta = (t, max, px, peso) => { fuente(px, peso); let s = String(t); while (s.length > 3 && g.measureText(s).width > max) s = s.slice(0, -2); return s === String(t) ? s : s.trim() + '…' }
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H)
  // Encabezado
  const logo = await cargarImg('./logo-mqi.png')
  if (logo) { const k = Math.min(150 / logo.width, 60 / logo.height); g.fillStyle = acento; g.fillRect(P, 36, logo.width * k + 20, logo.height * k + 16); g.drawImage(logo, P + 10, 44, logo.width * k, logo.height * k) }
  texto(EMPRESA, W - P, 58, { px: 18, peso: 700, alin: 'right' })
  if (d.nit) texto('NIT ' + d.nit, W - P, 80, { px: 13, color: suave, alin: 'right' })
  texto('COMPROBANTE DE PAGO', W - P, 104, { px: 14, peso: 700, color: suave, alin: 'right' })
  g.strokeStyle = acento; g.lineWidth = 2; g.beginPath(); g.moveTo(P, 124); g.lineTo(W - P, 124); g.stroke()
  // Persona
  texto(emp.Nombre, P, 160, { px: 20, peso: 700 })
  texto([emp.Cedula && 'C.C. ' + emp.Cedula, emp.Cargo, emp.Area].filter(Boolean).join(' · '), P, 184, { px: 14, color: suave })
  texto(d.periodo, W - P, 160, { px: 14, peso: 600, alin: 'right' })
  if (emp.Salario) texto('Salario básico mensual: ' + $(emp.Salario), W - P, 184, { px: 13, color: suave, alin: 'right' })
  let y = 218
  const colW = (W - 2 * P - 30) / 2
  filas.forEach((f) => {
    if (f.t === 'titulo') {
      y += 14; g.fillStyle = '#f3f4f6'; g.fillRect(P, y, W - 2 * P, 30)
      texto(f.txt, P + 12, y + 20, { px: 14, peso: 700, color: acento }); y += 40
    } else if (f.t === 'nota') {
      texto(recorta(f.txt, W - 2 * P, 13, 400), P, y + 14, { px: 13, color: suave }); y += 30
    } else if (f.t === 'dos') {
      ;[[f.izq, P], [f.der, P + colW + 30]].forEach(([[tit, ls], x]) => {
        texto(tit, x, y + 16, { px: 12, peso: 700, color: suave })
        if (!ls.length) texto('—', x, y + 44, { px: 14, color: suave })
        ls.forEach(([n, v], i) => { texto(recorta(n, colW - 130, 14, 400), x, y + 44 + i * 30, { px: 14 }); texto($(v), x + colW, y + 44 + i * 30, { px: 14, alin: 'right' }) })
      })
      y += alto(f)
    } else if (f.t === 'total') {
      g.strokeStyle = linea; g.lineWidth = 1; g.beginPath(); g.moveTo(P, y + 6); g.lineTo(W - P, y + 6); g.stroke()
      texto(f.txt, P, y + 32, { px: 15, peso: 700 }); texto($(f.v), W - P, y + 32, { px: 16, peso: 700, alin: 'right' }); y += 50
    }
  })
  // Total a pagar
  y += 16; g.fillStyle = acento; g.fillRect(P, y, W - 2 * P, 52)
  texto('TOTAL A PAGAR', P + 16, y + 33, { px: 17, peso: 700, color: '#ffffff' })
  texto($(totalPagar), W - P - 16, y + 34, { px: 20, peso: 700, color: '#ffffff', alin: 'right' })
  texto('Generado el ' + fechaCorta(hoyCO()) + ' · Documento informativo del pago', P, H - 22, { px: 11, color: suave })
  return cv
}

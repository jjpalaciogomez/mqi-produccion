import { BotonAyuda } from '../ayuda.jsx'

// Las OP ya no se crean a mano: salen de una cotización aprobada (número consecutivo, ítems, horas y materiales)
export default function NuevaOP({ rol }) {
  return (
    <div className="angosto">
      <div className="titulo-pagina"><h1>Nueva orden de producción</h1><BotonAyuda clave="nueva" rol={rol} /></div>
      <div className="tarjeta">
        <p style={{ marginTop: 0 }}>Las OP se crean desde una <b>cotización aprobada</b>: el sistema les da el número consecutivo y les pasa los ítems, las horas presupuestadas por área y los materiales autorizados.</p>
        <p>Abre la cotización, apruébala y pulsa <b>Pasar a OP</b>. Si el proyecto tiene OT de Diseño, la eliges ahí mismo.</p>
        <div className="acciones"><a className="btn btn-sec" href="#/">Volver al tablero</a><a className="btn" href="#/cotizaciones">Ir a Cotizaciones</a></div>
      </div>
    </div>
  )
}

// ----- Configuración · Inventario y cotización -----
// Factores para cotizar, bodegas y unidades de medida, e importación desde el programa anterior.
import FactoresCotizacion from './FactoresCotizacion.jsx'
import Inventario from '../inventario/Inventario.jsx'

const PESTANAS = [['factores', 'Factores para cotizar'], ['bodegas', 'Bodegas y unidades'], ['importar', 'Importar del programa anterior']]
export const pestanasInvCot = (rol) => (['admin', 'direccion'].includes(rol) ? PESTANAS : rol === 'almacenista' ? PESTANAS.filter(([k]) => k === 'bodegas') : [])

export default function InventarioCotizacion({ perfil, tab }) {
  const pest = pestanasInvCot(perfil.rol)
  const t = pest.some(([k]) => k === tab) ? tab : pest[0]?.[0]
  return (
    <div className="pagos">
      <div className="titulo-pagina"><h1>Inventario y cotización</h1></div>
      {pest.length > 1 && (
        <div className="segmentado pestañas" style={{ marginBottom: 10 }}>
          {pest.map(([k, txt]) => <button key={k} className={t === k ? 'sel' : ''} onClick={() => { window.location.hash = '/config/inventario/' + k }}>{txt}</button>)}
        </div>
      )}
      {t === 'factores' && <FactoresCotizacion />}
      {(t === 'bodegas' || t === 'importar') && <Inventario key={t} vista={t} perfil={perfil} />}
    </div>
  )
}

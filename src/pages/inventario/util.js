import { sb, q } from '../../supabase.js'

export const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// Lee una tabla completa por páginas (Supabase entrega máximo 1000 filas por consulta)
export async function leerTodo(tabla, cols = '*', orden = 'nombre', desempate = 'id') {
  const filas = []
  for (let desde = 0; ; desde += 1000) {
    let c = sb.from(tabla).select(cols).order(orden)
    if (desempate) c = c.order(desempate)
    const p = await q(c.range(desde, desde + 999))
    filas.push(...p)
    if (p.length < 1000) return filas
  }
}

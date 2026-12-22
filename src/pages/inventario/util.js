import { sb, q } from '../../supabase.js'

export const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// Lee una tabla completa por páginas (Supabase entrega máximo 1000 filas por consulta)
export async function leerTodo(tabla, cols = '*', orden = 'nombre') {
  const filas = []
  for (let desde = 0; ; desde += 1000) {
    const p = await q(sb.from(tabla).select(cols).order(orden).order('id').range(desde, desde + 999))
    filas.push(...p)
    if (p.length < 1000) return filas
  }
}

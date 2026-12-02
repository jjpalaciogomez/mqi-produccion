// Formatos de página y ajustes de las órdenes de producción (sin dependencias del lienzo,
// para que Configuración no cargue la librería de dibujo)
export const FORMATO_PX = { A4H: [1123, 794], A4V: [794, 1123], A3H: [1587, 1123], A3V: [1123, 1587] }
export const FORMATO_MM = { A4H: [297, 210], A4V: [210, 297], A3H: [420, 297], A3V: [297, 420] }
export const NOMBRE_FORMATO = { A4H: 'A4 horizontal', A4V: 'A4 vertical', A3H: 'A3 horizontal', A3V: 'A3 vertical' }
export const AJUSTES_OP_BASE = { formatos: ['A4H', 'A3H', 'A4V', 'A3V'], formato_defecto: 'A4H', pie: 'Más Que Impresos S.A.S. · Documento controlado de producción' }

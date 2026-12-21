# Design QA — Escritorio y calendario unificados

## Evidencia

- Source visual truth: `C:/Users/augus/.codex/generated_images/01a03ec9-5d85-70d1-94d4-fadbb838d998/exec-82ecaf69-d0e0-4bca-9ac2-132f14dd693e.png`
- Implementación desktop: `C:/Users/augus/.codex/visualizations/2026/08/26/01a03ec9-5d85-70d1-94d4-fadbb838d998/home-calendar-qa/implementation-desktop.jpg`
- Implementación mobile: `C:/Users/augus/.codex/visualizations/2026/08/26/01a03ec9-5d85-70d1-94d4-fadbb838d998/home-calendar-qa/implementation-mobile.jpg`
- Comparación final lado a lado: `C:/Users/augus/.codex/visualizations/2026/08/26/01a03ec9-5d85-70d1-94d4-fadbb838d998/home-calendar-qa/comparison-final.jpg`
- Comparación inicial: `C:/Users/augus/.codex/visualizations/2026/08/26/01a03ec9-5d85-70d1-94d4-fadbb838d998/home-calendar-qa/comparison-initial.jpg`

## Viewports y normalización

- Fuente: 1487 × 1058 px.
- Desktop: viewport CSS 1487 × 1058, DPR 1; captura full-page 1476 × 1311 px por scrollbar y contenido inferior.
- Mobile: viewport solicitado 390 × 844, área útil capturada 380 × 822 px, DPR 1.
- Comparación: canvas 1600 × 900; captura útil 1590 × 894. Fuente e implementación se normalizaron en dos columnas de igual ancho, con escala proporcional y origen superior.
- Estado: escritorio con tareas vencidas, del día y próximas; vista `Hoy` activa. Mobile en la misma carga inicial.

## Comparación full-view

La implementación conserva la composición elegida: navegación azul, encabezado compacto, cuatro métricas, calendario mensual dominante, bandeja operativa a la derecha y agenda detallada debajo. La jerarquía, los colores de marca, las superficies blancas y el orden de lectura coinciden con el diseño.

## Comparación focal

Se revisaron específicamente calendario + bandeja porque concentran la interacción. En la primera iteración, las celdas del calendario y las tarjetas laterales eran demasiado altas: mostraban pocas tareas y desplazaban el detalle fuera del primer recorrido. Se redujeron alturas, padding y líneas de descripción; la segunda comparación muestra una densidad equivalente sin perder legibilidad.

## Superficies obligatorias

- Tipografía: mantiene la familia y escala del ERP, títulos en peso alto y texto operativo compacto; no hay cortes problemáticos.
- Espaciado/layout: grilla 2:1 estable, calendario y bandeja alineados, ritmo vertical consistente. Sin overflow horizontal en 380 px.
- Colores/tokens: azul Starlim, grises y estados semánticos coinciden; contraste correcto.
- Imágenes/activos: solo se usa el logo oficial existente; no se sustituyeron activos por dibujos o placeholders.
- Copy/contenido: “Bandeja de trabajo”, las cinco vistas y los estados explican la acción sin duplicar el antiguo Calendario.
- Interacciones: enlaces de mes, días y cinco vistas presentes; acción Completar conectada al endpoint real; enlaces históricos redirigen a Inicio; cero errores de consola en desktop y mobile.

## Historial de iteración

1. P2 — densidad excesiva en calendario y bandeja lateral.
   - Evidencia: `comparison-initial.jpg`.
   - Corrección: celdas desktop de 128 a 96 px mínimos, métricas de 120 a 96 px, tarjetas laterales compactadas y descripción limitada a una línea.
   - Evidencia posterior: `comparison-final.jpg`.
   - Resultado: resuelto.

## Findings finales

No quedan diferencias P0, P1 o P2 accionables. Como refinamiento P3, el diseño conceptual agrupa visualmente la bandeja por tramos del día; la implementación prioriza las cinco vistas solicitadas y el orden real del backend, lo que se considera una desviación funcional intencional.

## Interacciones verificadas

- Cambio de mes y selección de día expuestos como enlaces accesibles.
- Vistas Hoy, Próximos, Equipo, Vencidos e Historial presentes.
- Acción Completar expuesta con estado de carga y manejo de error.
- Responsive sin overflow horizontal en 380 px.
- Consola del navegador sin errores.

final result: passed

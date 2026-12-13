# Calculadora de fichas de Casa Linda Poker

La calculadora prepara la mesa y permite registrar cambios del banco físico. El reparto y las recompras se simulan localmente en un Web Worker. Confirmar abre el banco. Las recompras simuladas nunca modifican la caja de una partida.

## Un motor para los dos maletines

- **Numeradas.** Se conservan los puntos impresos `1, 5, 25, 100, 500, 1.000` y el inventario inicial de 500 fichas `[100,150,100,100,25,25]`. Automático compara ×100 y ×1.000. Manual respeta la escala elegida. Una BB puede formarse con varias fichas.
- **Colores automáticos.** Se prueba primero la serie SB, BB, 5 BB, 10 BB y 50 BB. La búsqueda considera unidades comunes, otros múltiplos y series decimales. Si algún asiento queda sin una BB, el motor también prueba reservar fichas para abrir y cubrir el resto con una negra o varias azules del mismo valor total. Una reasignación de colores se identifica y requiere confirmación. Cada posición del inventario sigue representando el mismo color físico.
- **Colores personalizados.** Se respetan los cinco valores ascendentes del usuario. La normalización interna por máximo común divisor mantiene los montos exactos. El inventario inicial por color sigue en cero hasta que se carguen las existencias reales.

Los dos maletines usan la misma búsqueda por escala o familia. Se verifican los montos en guaraníes enteros, las ciegas efectivas, la suma individual de cada stack y la disponibilidad física de cada denominación. El máximo es de 1.000 fichas por denominación, con mesas de dos a diez personas.

La búsqueda compara repartos iguales y, cuando falta cobertura o hay existencias desparejas, prueba repartos mixtos. Se usan soluciones iniciales exactas, programación dinámica acotada, poda y memoria de estados fallidos. En los finalistas se priorizan el acceso a ambas ciegas, la cobertura mínima por jugador, los canjes disponibles, hasta cinco pagos independientes de BB, las apuestas habituales y la reserva del banco. También se evalúan la primera recompra, las fichas intermedias, la concentración del capital, la cantidad de fichas y la igualdad entre asientos.

**Mayor autonomía** requiere al menos una BB por asiento y una mejora en los pagos directos de SB o 2,5 BB. Mantiene la cobertura objetivo de hasta cinco BB, comprueba la reserva y los canjes importantes y avisa si disminuyen los pagos de BB o los canjes inmediatos. Con suficientes fichas de colores, a 100/200 y 20.000 Gs. sustituye una roja de 200 por dos blancas de 100. Permite formar cada múltiplo de 100 hasta 20.000 desde el stack inicial.

Al activar los valores automáticos se conservan las últimas cinco denominaciones personalizadas válidas aunque estuviera incompleto el campo en edición. Las preferencias de este dispositivo y la configuración guardada en el servidor son independientes del banco ya confirmado.

## Cómo leer el banco

El banco mostrado resulta de restar los stacks al inventario y reproducir los movimientos confirmados. Al fraccionar una ficha en circulación se entregan fichas menores por el mismo total. Al pagar 200 con 2.000, la diferencia es 1.800. La entrega incluye los 200 que van al pozo. Además de las ocho primeras opciones ordenadas por liquidez se conservan las soluciones verificadas para SB, BB, el canje completo y la reposición en fichas de BB. La vista previa identifica pozo y vuelto.

- **Capacidad de entrega** cuenta las parejas de pagos disjuntos de SB y vuelto que puede preparar el banco. **Canjes inmediatos** exige además una BB por operación ya en circulación que necesite cambio. Puede venir en varias fichas. Se cuentan entradas y salidas distintas, sin reutilizar piezas recibidas. La mesa se mide en conjunto, sin atribuir propiedad individual. La cantidad de fichas de valor BB en circulación se muestra por separado.
- **Cambiar BB para la SB** registra en un solo movimiento la entrada, la entrega y el subconjunto destinado al pozo. Se validan ambas existencias antes de intercambiar. Un solo deshacer revierte el movimiento entero. Los registros anteriores de una sola ficha siguen siendo válidos.
- La reserva simula un canje por cada dos jugadores redondeando hacia arriba si la SB es menor que la BB, un fraccionamiento por denominación superior a la BB en circulación y, cuando corresponde, un pago adicional de BB con una ficha grande. No se reutilizan las fichas recibidas en esta simulación. La reserva es una referencia operativa que puede agotarse.
- Una recompra retira capital. Las cantidades exactas y con reserva son capacidades demostradas mediante secuencias concretas. Cada retiro protegido debe dejar una reserva válida. Se muestra el saldo posterior a la primera entrega sugerida y, si esa entrega sacrifica recompras, cómo iniciar la serie de mayor cantidad comprobada. Pueden existir otras secuencias mejores. Recuperar fichas de los jugadores requiere un nuevo movimiento real.

## Sesiones y límites

Las dos claves de `poker_settings` son `chip_calculator_v1` y `chip_calculator_case2_v1`. Cada una tiene una configuración, un banco opcional y su propia revisión. Guardar preferencias conserva los valores de la sesión confirmada. La API exige administrador para escribir, valida el maletín, el reparto, los cambios y la revisión previa. Se pueden deshacer movimientos y reconstruir hasta 500 por sesión. Una escala retirada se puede seguir usando en un banco histórico. Confirmar un nuevo reparto exige una escala vigente y autorización explícita para sustituir la sesión anterior.

El servidor lee las sesiones históricas y al guardar registra el estado, una revisión nueva y hasta 32 comprobantes recientes en la misma escritura condicional. Una repetición con el mismo identificador y contenido devuelve el estado vigente. Un intento antiguo cuyo comprobante venció tiene una revisión obsoleta, incluso después de deshacer. La revisión del cliente también queda vinculada al inicio de sesión del administrador.

La pestaña guarda el intento pendiente en `sessionStorage` antes de enviarlo. Si no puede hacerlo, no envía la operación. Ante una respuesta perdida oculta el saldo sin verificar y bloquea movimientos y exportaciones. Vuelve a intentar la misma operación al reconectar, recargar la pestaña o recuperar el foco y con esperas crecientes de 600 ms a 15 s. Ante rechazo recupera el estado del servidor. Las pestañas visibles también consultan cada 30 s. Conviene mantener la pestaña abierta hasta verificar el resultado del movimiento físico.

Los presupuestos se cuentan por pasos, con hasta 500.000 para la comparación, 200.000 por escala o familia fija y 45.000 por familia automática de colores. Hay límites independientes para pagos y análisis del banco. Se conservan los repartos exactos ya encontrados. Una comparación de liquidez interrumpida también puede dejar el resultado provisional.

Para dos o tres asientos con hasta 60 fichas utilizables se comparan todas las mezclas y bancos dentro del presupuesto. En mesas mayores la búsqueda compacta, los grupos de candidatos y la preferencia por una familia convencional que ya cubra los objetivos son heurísticas. Cuando falta una apertura jugable se amplía el tamaño de los stacks. La suma de las fichas utilizables de mayor valor sí demuestra un mínimo físico de piezas. Solo cuando ese máximo coincide con el total exigido y se agota el cupo de piezas puede fijarse el conjunto retirado.

| Estado | Interpretación |
|---|---|
| Verificado | Reparto exacto con las operaciones comprobadas. La selección se hace sobre candidatos acotados. |
| Con limitaciones | El reparto cierra y se detallan las dificultades concretas. |
| Provisional | El reparto cierra, pero alguna comparación o verificación alcanzó el presupuesto. |
| Imposible | Una restricción física o una comprobación exhaustiva descarta la configuración solicitada. Las sugerencias mostradas se probaron para la mesa completa. |
| Búsqueda inconclusa | Se agotó el presupuesto sin encontrar un reparto. |
| Sin familia automática verificada | Las series de valores exploradas no alcanzaron. Se pueden probar valores personalizados. |

## Verificación reproducible

- `node --test "tests/chip*.test.mjs"` ejecuta las matrices, los casos de banco, la API y las regresiones. `npm test` incluye además la compilación y el resto del proyecto.
- `node tests/chip-browser.mjs` ejecuta por separado las regresiones de la interfaz con Chromium, el Worker y SQLite en memoria. Busca Edge en el directorio de programas de Windows o `chromium` en el PATH de otros sistemas. Podés indicar otro ejecutable con `CHROME_PATH`.
- `node tests/chip-comparison.mjs` compara el árbol de trabajo con el motor de `cab1064` leído desde Git. Requiere ese objeto en el historial local. Se ejecuta por separado para mantener la suite habitual rápida.
- Se reemplazaron expectativas antiguas que exigían exclusivamente la serie decimal, una segunda opción obligatoria o contar únicamente fichas individuales de BB. Se comprueban las denominaciones relativas, la ventaja real de la alternativa y los pagos con fichas disjuntas. Se conserva la prueba de pagos independientes con una SB representable y se prueba por separado el rechazo de la SB incompatible. La verificación de un reparto se distingue de una prueba de optimalidad global.

## Resultados finales de la verificación local

La suite pasó 177 pruebas, incluidas 105 de la calculadora, y se verificaron 10 escenarios adicionales en Edge. Se mantuvieron las 81 mesas compatibles del primer maletín y las 90 del segundo. Los 27 contraejemplos iniciales alcanzaron la mejor puntuación del oráculo en los seis criterios operativos comparados. Esto no demuestra optimalidad global en inventarios grandes.

### Referencia histórica del rediseño inicial, previa a las correcciones de auditoría

Medición local del 13 de diciembre de 2026 con Node 26.13.1 en Windows. Cada maletín tiene su propia matriz de diez escenarios por nueve tamaños de mesa. El segundo usa **80 fichas de cada color como inventario de ensayo**. Los tiempos corresponden a una pasada de `recommend` sobre las mesas compatibles, sin carga de la interfaz ni arranque del Worker. Variarán según el equipo.

| Medición | Numeradas antes | Numeradas ahora | Colores antes | Colores ahora |
|---|---:|---:|---:|---:|
| Mesas con importe exacto | 81/90 | 81/90 | 90/90 | 90/90 |
| Mesas donde todos pueden pagar al menos cinco BB independientes | 63/81 | 74/81 | 52/90 | 90/90 |
| Mesas con reserva según el criterio nuevo | 71/81 | 71/81 | 90/90 | 90/90 |
| Apuestas enteras de 1 a 20 BB al alcance de todos | 1.620/1.620 | 1.620/1.620 | 1.638/1.800 | 1.800/1.800 |
| Mesas con la composición de referencia exacta | 7 | 6 | 0 | 90 |
| Fichas por asiento, promedio de mesas | 15,99 | 16,78 | 12,28 | 11,30 |
| Tiempo p95 en ms | 86,13 | 10,36 | 1.437,32 | 3,90 |

El comparador vuelve a contar los pagos de cada versión usando fichas físicas. Cada importe de apuesta se prueba por separado. Para los cinco pagos de BB se exigen cinco conjuntos disjuntos. La columna de reserva aplica la misma prueba de cambio a los bancos de ambas versiones.

### Maletín 1 con seis jugadores

El orden de cada vector es el de los puntos impresos. Multiplicá por la escala para obtener el valor en guaraníes. El banco queda después de entregar los seis stacks.

| Buy-in | SB/BB | Escala | Fichas por jugador | Banco restante |
|---:|---|---:|---|---|
| 10.000 | 100/200 | ×100 | 10,3,3,0,0,0 | 40,132,82,100,25,25 |
| 20.000 | 100/200 | ×100 | 10,3,3,1,0,0 | 40,132,82,94,25,25 |
| 20.000 | 200/400 | ×100 | 15,2,3,1,0,0 | 10,138,82,94,25,25 |
| 25.000 | 250/500 | — | SB incompatible | Sin movimientos |
| 30.000 | 300/600 | ×100 | 5,9,2,2,0,0 | 70,96,88,88,25,25 |
| 50.000 | 500/1.000 | ×100 | 0,10,2,4,0,0 | 100,90,88,76,25,25 |
| 100.000 | 500/1.000 | ×100 | 0,10,2,4,1,0 | 100,90,88,76,19,25 |
| 100.000 | 1.000/2.000 | ×1.000 | 10,3,3,0,0,0 | 40,132,82,100,25,25 |
| 500.000 | 5.000/10.000 | ×100 | 0,0,0,5,3,3 | 100,150,100,70,7,7 |
| 1.000.000 | 5.000/10.000 | ×1.000 | 0,10,2,4,1,0 | 100,90,88,76,19,25 |

- A 300/600 y 30.000 Gs., pasar de 14 a 18 fichas permite cinco pagos de BB en lugar de cuatro. Cada pago combina 500 y 100.
- Con 500.000 Gs. y ocho jugadores, el reparto histórico dejaba una sola ficha de 50.000. Fraccionar 100.000 requería seis piezas. En ×100 hay también una mezcla con dos fichas de 50.000 restantes y una recompra protegida. Al empatar en servicio y cobertura de la primera recompra, se prefiere un reparto idéntico antes de reducir el número de piezas. La selección actual usa ×1.000, paga la SB directamente, cambia 100.000 con cuatro de 25.000 y permite 42 recompras protegidas. Esto explica la reducción de siete a seis coincidencias literales con el casino.
- Para 500.000 Gs. y diez jugadores la selección corregida verifica ×1.000 sin agotar el presupuesto. Cada asiento recibe diez fichas de 5.000, dos de 25.000 y cuatro de 100.000. Quedan 41 recompras exactas, 40 con reserva. Con ×100 las 249 piezas mayores suman 4.997.500 y las 250 mayores llegan a 5.000.000. Se logra con cinco stacks de cada tipo, `[0,0,8,13,1,3]` y `[0,0,12,7,4,2]`. El banco de 85.000 no alcanza para fraccionar 100.000.
- Para 25.000 Gs., 250 no es múltiplo de 100 ni de 1.000. Se comprobó la alternativa 300/600 en los nueve tamaños de mesa. Cambia la profundidad a 41,67 BB y requiere elección del usuario.

### Maletín 2 automático con seis jugadores

El orden convencional es blanca, roja, verde, azul y negra. En las 90 mesas de prueba se conservó la asignación SB, BB, 5 BB, 10 BB y 50 BB. Los tres escenarios de 100 BB agregan una negra al reparto de 50 BB.

| Buy-in | SB/BB | Cantidades por jugador | Total | Banco restante |
|---:|---|---|---:|---|
| 10.000 | 100/200 | 0,5,3,3,0 | 11 | 80,50,62,62,80 |
| 20.000 | 100/200 | 0,5,3,3,1 | 12 | 80,50,62,62,74 |
| 20.000 | 200/400 | 0,5,3,3,0 | 11 | 80,50,62,62,80 |
| 25.000 | 250/500 | 0,5,3,3,0 | 11 | 80,50,62,62,80 |
| 30.000 | 300/600 | 0,5,3,3,0 | 11 | 80,50,62,62,80 |
| 50.000 | 500/1.000 | 0,5,3,3,0 | 11 | 80,50,62,62,80 |
| 100.000 | 500/1.000 | 0,5,3,3,1 | 12 | 80,50,62,62,74 |
| 100.000 | 1.000/2.000 | 0,5,3,3,0 | 11 | 80,50,62,62,80 |
| 500.000 | 5.000/10.000 | 0,5,3,3,0 | 11 | 80,50,62,62,80 |
| 1.000.000 | 5.000/10.000 | 0,5,3,3,1 | 12 | 80,50,62,62,74 |

En el caso de 20.000 Gs. a 100/200, la recomendada deja 80 blancas en el banco y 30 rojas en circulación. Hay **30 canjes inmediatos** y material para 40 entregas. Mayor autonomía deja 68 blancas y 24 rojas en circulación, con **24 canjes inmediatos** y material para 34 entregas. En ambos casos se llega a la capacidad de entrega cambiando previamente dos verdes de 1.000 por cinco rojas cada una. Se comprobaron 47 recompras exactas y 46 conservando la reserva. La primera sugerencia usa dos negras de 10.000. Estas capacidades corresponden a simulaciones distintas sobre el mismo banco inicial.

### Inventarios ajustados y operaciones consecutivas

- De 117 configuraciones de colores, 109 tuvieron reparto exacto con al menos una BB por jugador. En las otras ocho, con dos fichas de cada color y tres a diez jugadores, las familias evaluadas no dieron una solución. El diagnóstico permite probar valores personalizados.
- Se verificaron las 840 permutaciones de siete cambios desde `[6,15,6,8,1]`. Al retirar después el stack original de 20.000 quedaron `[0,3,1,2,1]`, equivalentes a 15.600 Gs. y cero canjes para la SB. Con otro inventario más ajustado se completaron 756 de 840 secuencias. Agregar una roja o dos blancas permitió completar las 840 bajo la misma política.
- Se cubren también 20 configuraciones de escalas manuales, valores personalizados, ciegas en proporción diferente de 1 a 2, inventarios numerados restringidos, cambios de color explícitos y 100 mesas pequeñas con semilla fija comparadas contra asignación exhaustiva independiente.

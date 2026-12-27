# Estado · USD-COP

- Última actualización: 2026-12-26 · Bruno.
- Objetivo: conversión manual y lectura de precios en COP/USD, sin registro.
- Stack: sitio estático, OCR independiente y service worker para la página de conversión.
- Hecho: la entrada manual COP reconoce grupos colombianos completos al escribir, por ejemplo `50.000`. Se conservan los centavos USD, el pegado y la conversión inversa.
- Hecho: barra Convertir, Escanear, Cambio. Los dos campos de Cambio comparten el formato de miles de Convertir. Pruebas de escritura simulada con 2,500.35 USD, 35,240,946 COP y 3,850.50 COP, pegado, restauración y cálculo.
- Hecho: Cambio en index.html con tasa editable, referencia de Frankfurter, diferencia en COP y restauración. Sin comisiones adicionales.
- Cambio muestra la referencia fechada bajo el campo. Al cargar o volver del segundo plano se consulta la tasa y se descarta la oferta manual. Se conservan el monto y su moneda en sesión. Probado con eventos simulados de visibilidad, restauración, recarga y red no disponible.
- Cambio permite invertir USD y COP sin modificar el monto escrito ni la tasa en COP por USD. Comprobado con 350,000 COP a 3,500 = 100 USD y diferencia de 12.50 USD frente a 4,000.
- La explicación termina en «cuánto recibirás por tu dinero» debajo de la tarjeta de Cambio, antes de la navegación. Verificados el HTML de la sección y los cálculos en ambas direcciones.
- Decisiones tomadas: conservar Convertir y Scan independientes. Diseño adaptable siguiendo https://github.com/GoogleChrome/modern-web-guidance (clamp y unidades de contenedor).
- Pruebas de lógica con DOM simulado: 100 USD a 3.850,50, formatos alternos, ajustes, tasa cero, comparación, inversa, restauración y recuperación del borrador tras cargar la versión previa y volver. Pendiente validar interfaz móvil y recarga real sin conexión.
- En progreso: sin cambios en Scanner, fuentes de tasa ni formato almacenado.
- Siguiente paso: comprobar el teclado del dispositivo físico. La tasa guardada es de referencia; no garantiza el cambio final del banco.
- Como probar: abrir el sitio local, escribir `50.000` sin pegar, convertir, invertir y escribir `16.89`. Abrir con red una vez, luego verificar la conversión manual sin conexión cuando haya una tasa guardada.

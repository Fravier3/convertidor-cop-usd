# Estado · USD-COP

- Última actualización: 2026-12-14 · Bruno.
- Objetivo: conversión manual y lectura de precios en COP/USD, sin registro.
- Stack: sitio estático, OCR independiente y service worker para la página de conversión.
- Hecho: la entrada manual COP reconoce grupos colombianos completos al escribir, por ejemplo `50.000`. Se conservan los centavos USD, el pegado y la conversión inversa.
- En progreso: sin cambios en Scanner, fuentes de tasa ni formato almacenado.
- Siguiente paso: comprobar el teclado del dispositivo físico. La tasa guardada es de referencia; no garantiza el cambio final del banco.
- Como probar: abrir el sitio local, escribir `50.000` sin pegar, convertir, invertir y escribir `16.89`. Abrir con red una vez, luego verificar la conversión manual sin conexión cuando haya una tasa guardada.

package dev.remlam.bakery

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.util.Collections
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DesplieguesTest {
    private val espera = Despliegue("pixi", "https://x", "mapo", "", "a".repeat(40), "b".repeat(40), "modo manual", "t1", true, false)
    private val lanzado = Lanzado(espera, hasta = 100)

    @Test
    fun `solo salen los que esperan`() {
        val alDia = espera.copy(proyecto = "proun", pendiente = "")
        val ajeno = espera.copy(proyecto = "ryoko", pendiente = "", etapa = "salud")
        val sinPermiso = espera.copy(proyecto = "senku", controlable = false)
        val f = filas(listOf(alDia, espera, ajeno, sinPermiso), emptyMap())

        assertEquals(listOf("mapo" to true, "senku" to false), f.map { it.d.proyecto to it.boton })
        assertEquals("bbbbbbb espera visto bueno: modo manual", f[0].texto)
    }

    @Test
    fun `lo lanzado se sigue hasta saber como termino`() {
        // Recién lanzado, la máquina todavía lo reporta pendiente: ni botón ni final
        val l = lanzado.seguir(espera, 50)
        assertEquals(Fila(espera, "Desplegando…"), filas(listOf(espera), mapOf(espera.clave to l)).single())

        val enCurso = espera.copy(pendiente = "", etapa = "salud", cambio = "t2")
        val corriendo = l.seguir(enCurso, 60)
        assertEquals("Desplegando: salud…", filas(listOf(enCurso), mapOf(espera.clave to corriendo)).single().texto)

        val bien = espera.copy(pendiente = "", desplegado = "b".repeat(40), cambio = "t3")
        assertEquals(Fila(bien, "Desplegado bbbbbbb"), corriendo.seguir(bien, 70).fin)
        val mal = espera.copy(pendiente = "", motivo = "falló salud", cambio = "t3")
        assertEquals(Fila(mal, "No se desplegó: falló salud", mal = true), corriendo.seguir(mal, 70).fin)
    }

    @Test
    fun `si la maquina nunca lo reporta se dice y se puede reintentar`() {
        val l = lanzado.seguir(espera, 101)

        assertTrue(l.fin!!.mal)
        assertTrue(filas(listOf(espera), mapOf(espera.clave to l)).single().boton)
    }

    @Test
    fun `un commit nuevo que espera le gana al resultado anterior`() {
        val bien = espera.copy(pendiente = "", desplegado = "b".repeat(40), cambio = "t2")
        val l = lanzado.seguir(bien, 50)
        val otro = bien.copy(pendiente = "c".repeat(40))

        assertTrue(filas(listOf(otro), mapOf(espera.clave to l)).single().texto.startsWith("ccccccc espera"))
    }

    /** Un servidor de mentira con una respuesta por ruta. Devuelve los cuerpos de los POST. */
    private fun con(respuestas: Map<String, Pair<Int, String>>, prueba: (String) -> Unit): List<String> {
        val cuerpos = Collections.synchronizedList(mutableListOf<String>())
        val s = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        s.createContext("/") { x ->
            if (x.requestMethod == "POST") cuerpos += x.requestBody.readBytes().toString(Charsets.UTF_8)
            val (codigo, texto) = respuestas[x.requestURI.path] ?: (404 to "{}")
            val b = texto.toByteArray()
            x.sendResponseHeaders(codigo, b.size.toLong())
            x.responseBody.use { it.write(b) }
        }
        s.start()
        try {
            prueba("http://127.0.0.1:${s.address.port}")
        } finally {
            s.stop(0)
        }
        return cuerpos
    }

    @Test
    fun `junta las maquinas y dice cual no respondio`() {
        val libre = ServerSocket(0).use { it.localPort }
        val d = """{"proyecto":"mapo","modo":"manual","etapa":"","desplegado":"aaaaaaa","pendiente":"bbbbbbb","motivo":"m","cambio":"t","controlable":true,"lanzado":false}"""
        // Más de 64 KB: las gráficas van en la misma respuesta
        val maquina = """{"relleno":"${"x".repeat(100_000)}","servicios":[{"nombre":"panel"},{"nombre":"mapo-despliegue","despliegue":$d}]}"""
        con(mapOf(
            "/api/maquinas" to (200 to """{"local":"pixi","agentes":{"yi":"http://127.0.0.1:$libre"}}"""),
            "/api/maquina" to (200 to maquina),
        )) { url ->
            val e = Panel(url) { true }.despliegues()
            assertEquals(mapOf("pixi" to listOf(Despliegue("pixi", url, "mapo", "", "aaaaaaa", "bbbbbbb", "m", "t", true, false))), e.maquinas)
            assertTrue(e.fallas.single().startsWith("yi "))
            // Sin permiso explícito, lo que no es del tailnet ni se consulta
            assertTrue(Panel(url).despliegues().maquinas.isEmpty())
        }
    }

    @Test
    fun `lanza con lo que espera el agente y cuenta por que no pudo`() {
        val cuerpos = con(mapOf("/api/despliegue" to (202 to """{"proyecto":"mapo","accion":"desplegar","lanzado":true}"""))) {
            assertTrue(Panel(it).desplegar("mapo") is Resultado.Hecho)
        }
        val o = JSONObject(cuerpos.single())
        assertEquals(listOf("mapo", "desplegar"), listOf(o.getString("proyecto"), o.getString("accion")))
        con(mapOf("/api/despliegue" to (409 to """{"error":"ya hay una orden en curso"}"""))) {
            assertEquals(Resultado.Rechazado("No se pudo: ya hay una orden en curso"), Panel(it).desplegar("mapo"))
        }
    }
}

package dev.remlam.bakery

import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.UnknownHostException
import javax.net.ssl.SSLException
import kotlin.concurrent.thread
import org.json.JSONException
import org.json.JSONObject

sealed class Resultado {
    abstract val aviso: String

    /** El panel lo confirmó. */
    data class Hecho(override val aviso: String) : Resultado()

    /** El panel dijo que no: reintentar igual daría lo mismo. */
    data class Rechazado(override val aviso: String) : Resultado()

    /** No llegó o no se sabe si llegó. Reintentar es seguro: un enlace ya agregado sale como repetido. */
    data class Falla(override val aviso: String) : Resultado()
}

/** Los despliegues de cada máquina que respondió, y por qué no se sabe de las demás. */
data class Estado(val maquinas: Map<String, List<Despliegue>>, val fallas: List<String>)

private const val DESPLEGAR = "/api/despliegue"
private const val TOPE = 65_536
private const val TOPE_MAQUINA = 1_048_576 // /api/maquina trae también gráficas y servicios: unos 20 KB hoy

/** La API del panel (`bakers/src/bakers/panel.py`) y la de los agentes (`agente.py`), que comparten rutas. Sin token: la identidad la pone Tailscale. */
class Panel(private val direccion: String, private val permitida: (String) -> Boolean = { direccionValida(it) != null }) {
    fun agregar(p: Pendiente): Resultado {
        val cuerpo = JSONObject().put("texto", textoParaCola(p.enlace, p.etiqueta))
        if (p.seccion != null) cuerpo.put("seccion", p.seccion)
        return pedir("/api/agregar", cuerpo) { r ->
            when {
                r.optInt("agregados") > 0 -> Resultado.Hecho("Agregado · ${r.optInt("en_cola")} en cola")
                r.optInt("repetidos") > 0 -> Resultado.Hecho("Repetido: ya estaba en la cola")
                r.optInt("ya_bajados") > 0 -> Resultado.Hecho("Ya estaba bajado")
                r.optInt("sin_enlace") > 0 -> Resultado.Rechazado("El panel no vio un enlace")
                else -> null
            }
        }
    }

    fun probar(): Resultado = pedir("/api/maquinas", null) { r ->
        if (r.has("local")) Resultado.Hecho("Listo: responde ${r.optString("local")}") else null
    }

    /** El panel responde por su máquina y dice dónde están los agentes de las demás; a cada una se le pregunta directo. */
    fun despliegues(): Estado {
        val maquinas = LinkedHashMap<String, String>()
        val r = pedir("/api/maquinas", null) { j ->
            if (!j.has("local")) return@pedir null
            maquinas[j.getString("local")] = direccion
            j.optJSONObject("agentes")?.let { a -> for (k in a.keys()) maquinas[k] = a.getString(k) }
            Resultado.Hecho("")
        }
        if (r !is Resultado.Hecho) return Estado(emptyMap(), listOf(r.aviso))
        val listas = arrayOfNulls<List<Despliegue>>(maquinas.size)
        maquinas.entries.mapIndexed { i, (nombre, url) ->
            thread {
                // La misma regla que la dirección escrita a mano: nada fuera del tailnet, aunque lo diga el panel
                if (permitida(url)) Panel(url).pedir("/api/maquina", null, TOPE_MAQUINA) { j ->
                    listas[i] = leerDespliegues(nombre, url, j)
                    Resultado.Hecho("")
                }
            }
        }.forEach { it.join() }
        val (bien, mal) = maquinas.keys.zip(listas).partition { it.second != null }
        return Estado(bien.associate { it.first to it.second!! }, mal.map { "${it.first} no responde: puede tener algo pendiente" })
    }

    /** Aprueba lo último de `verde`, igual que «Desplegar ya» en el panel. */
    fun desplegar(proyecto: String): Resultado =
        pedir(DESPLEGAR, JSONObject().put("proyecto", proyecto).put("accion", "desplegar")) { r ->
            if (r.optBoolean("lanzado")) Resultado.Hecho("Despliegue lanzado") else null
        }

    private fun pedir(ruta: String, cuerpo: JSONObject?, tope: Int = TOPE, leer: (JSONObject) -> Resultado?): Resultado {
        val c = URL(direccion + ruta).openConnection() as HttpURLConnection
        try {
            c.connectTimeout = 4_000
            c.readTimeout = 15_000 // el panel tarda hasta 8 s en resolver un enlace corto
            c.instanceFollowRedirects = false
            c.useCaches = false
            if (cuerpo != null) {
                val datos = cuerpo.toString().toByteArray()
                c.requestMethod = "POST"
                c.doOutput = true
                c.setRequestProperty("Content-Type", "application/json")
                c.setFixedLengthStreamingMode(datos.size)
                c.outputStream.use { it.write(datos) }
            }
            val codigo = c.responseCode
            val flujo = if (codigo < 400) c.inputStream else c.errorStream
            val texto = flujo?.use { it.readNBytes(tope).toString(Charsets.UTF_8) }.orEmpty()
            val json = try {
                JSONObject(texto)
            } catch (e: JSONException) {
                null
            }
            return when {
                codigo == 200 || codigo == 202 -> json?.let(leer) ?: Resultado.Falla("Esa dirección respondió, pero no es el panel")
                // El agente explica por qué no lo lanzó; un 502 sin JSON es de Tailscale, con el panel apagado
                ruta == DESPLEGAR && json?.has("error") == true -> Resultado.Rechazado("No se pudo: ${json.getString("error")}")
                codigo == 400 -> Resultado.Rechazado("El panel lo rechazó: ${json?.optString("error") ?: "400"}")
                codigo == 403 -> Resultado.Falla("El panel no reconoce tu cuenta de Tailscale (403)")
                codigo in 502..504 -> Resultado.Falla("Pixilate responde, pero el panel está apagado ($codigo)")
                else -> Resultado.Falla("Respuesta inesperada del panel ($codigo)")
            }
        } catch (e: JSONException) { // `leer` no encontró lo que esperaba
            return Resultado.Falla("El panel respondió algo que esta versión de la app no entiende")
        } catch (e: UnknownHostException) {
            return Resultado.Falla("No se encuentra el panel: ¿está prendido Tailscale?")
        } catch (e: SSLException) {
            return Resultado.Falla("La conexión segura falló; no se mandó nada")
        } catch (e: IOException) {
            return Resultado.Falla("El panel no responde: ¿Pixilate está apagada?")
        } finally {
            c.disconnect()
        }
    }
}

package dev.remlam.bakery

import android.content.Context
import android.os.Handler
import android.os.Looper
import kotlin.concurrent.thread
import org.json.JSONObject

/** El estado que cd.sh publica de un proyecto en una máquina. `url` es la de su agente (el panel, en la propia). */
data class Despliegue(
    val maquina: String, val url: String, val proyecto: String, val etapa: String, val desplegado: String,
    val pendiente: String, val motivo: String, val cambio: String, val controlable: Boolean, val lanzado: Boolean,
) {
    val clave get() = "$maquina/$proyecto"
    val enCurso get() = etapa.isNotEmpty() || lanzado
}

/** Los despliegues que trae `/api/maquina`. */
fun leerDespliegues(maquina: String, url: String, json: JSONObject): List<Despliegue> {
    val servicios = json.getJSONArray("servicios")
    return (0 until servicios.length()).mapNotNull { servicios.getJSONObject(it).optJSONObject("despliegue") }.map { d ->
        Despliegue(
            maquina, url, d.getString("proyecto"), d.getString("etapa"), d.getString("desplegado"),
            d.getString("pendiente"), d.getString("motivo"), d.getString("cambio"), d.getBoolean("controlable"),
            d.getBoolean("lanzado"),
        )
    }
}

/** Un renglón de «Por desplegar». */
data class Fila(val d: Despliegue, val texto: String, val boton: Boolean = false, val mal: Boolean = false)

/** Un despliegue lanzado desde la app. La máquina tarda en reportarlo, y mientras corre ya no está pendiente: sin
 *  esto desaparecería de la lista sin decir si salió bien. */
data class Lanzado(val antes: Despliegue, val hasta: Long, val visto: Boolean = false, val fin: Fila? = null) {
    fun seguir(ahora: Despliegue, reloj: Long): Lanzado = when {
        fin != null -> this
        ahora.enCurso -> copy(visto = true)
        ahora.desplegado != antes.desplegado -> copy(fin = Fila(ahora, "Desplegado ${ahora.desplegado.take(7)}"))
        visto || ahora.cambio != antes.cambio ->
            copy(fin = Fila(ahora, "No se desplegó: ${ahora.motivo.ifEmpty { "revisa su log en el panel" }}", mal = true))
        reloj > hasta -> copy(fin = Fila(ahora, "La máquina no reportó que empezara; revisa su log en el panel", mal = true))
        else -> this
    }
}

/** Solo lo que espera, más lo lanzado desde aquí. */
fun filas(todos: List<Despliegue>, lanzados: Map<String, Lanzado>): List<Fila> = todos.mapNotNull { d ->
    val l = lanzados[d.clave]
    when {
        // Un commit nuevo que espera vale más que cómo salió el anterior
        l != null && (l.fin == null || d.pendiente.isEmpty() || d.pendiente == l.antes.pendiente) ->
            l.fin?.copy(boton = l.fin.mal && d.pendiente.isNotEmpty() && d.controlable)
                ?: Fila(d, if (d.etapa.isEmpty()) "Desplegando…" else "Desplegando: ${d.etapa}…")
        d.pendiente.isEmpty() || d.enCurso -> null
        else -> Fila(
            d, "${d.pendiente.take(7)} espera visto bueno: ${d.motivo}" + if (d.controlable) "" else ". Se aprueba en la máquina.",
            boton = d.controlable,
        )
    }
}

/** Consulta las máquinas mientras la pantalla está abierta. Su estado se toca solo en el hilo principal. */
object Despliegues {
    private const val CADA_MS = 30_000L
    private const val CADA_EN_CURSO_MS = 4_000L
    private const val LANZADO_MS = 60_000L // lo que se espera el primer reporte de la máquina

    private val principal = Handler(Looper.getMainLooper())
    private val vuelta = Runnable { consultar() }
    private var contexto: Context? = null // null: nadie está mirando
    private var alCambiar: (() -> Unit)? = null
    private var consultando = false
    private val vistos = LinkedHashMap<String, List<Despliegue>>() // por máquina: si deja de responder no se vacía
    private val lanzados = HashMap<String, Lanzado>()

    /** Null hasta la primera respuesta. */
    var filas: List<Fila>? = null
        private set
    var fallas: List<String> = emptyList()
        private set

    fun abrir(c: Context, alCambiar: () -> Unit) {
        contexto = c.applicationContext
        this.alCambiar = alCambiar
        lanzados.values.removeAll { it.fin != null } // un resultado se lee una vez
        consultar()
    }

    fun cerrar() {
        contexto = null
        alCambiar = null
        principal.removeCallbacks(vuelta)
    }

    fun consultar() {
        val c = contexto ?: return
        principal.removeCallbacks(vuelta)
        if (consultando) return
        consultando = true
        val direccion = Envio.direccion(c)
        thread {
            val r = if (direccion == null) Estado(emptyMap(), listOf("Falta la dirección del panel, abajo en Ajustes"))
            else Panel(direccion).despliegues()
            principal.post {
                consultando = false
                recibir(r)
                if (contexto != null)
                    principal.postDelayed(vuelta, if (lanzados.values.any { it.fin == null }) CADA_EN_CURSO_MS else CADA_MS)
            }
        }
    }

    private fun recibir(r: Estado) {
        vistos.putAll(r.maquinas)
        val reloj = System.currentTimeMillis()
        for (d in r.maquinas.values.flatten()) lanzados.computeIfPresent(d.clave) { _, l -> l.seguir(d, reloj) }
        fallas = r.fallas
        pintar()
    }

    private fun pintar() {
        filas = filas(vistos.values.flatten(), lanzados)
        alCambiar?.invoke()
    }

    fun desplegar(d: Despliegue) {
        lanzados[d.clave] = Lanzado(d, System.currentTimeMillis() + LANZADO_MS)
        pintar()
        thread {
            val r = Panel(d.url).desplegar(d.proyecto)
            principal.post {
                // Con una falla de conexión no se sabe si llegó: se sigue mirando y la máquina lo dirá
                if (r is Resultado.Rechazado) {
                    lanzados[d.clave] = Lanzado(d, 0, fin = Fila(d, r.aviso, mal = true))
                    pintar()
                }
                consultar()
            }
        }
    }
}

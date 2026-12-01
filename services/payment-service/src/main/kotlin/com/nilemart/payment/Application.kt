package com.nilemart.payment

import io.ktor.http.HttpStatusCode
import io.ktor.serialization.kotlinx.json.json
import io.ktor.server.application.Application
import io.ktor.server.application.ApplicationStopping
import io.ktor.server.application.install
import io.ktor.server.engine.embeddedServer
import io.ktor.server.netty.Netty
import io.ktor.server.plugins.BadRequestException
import io.ktor.server.plugins.contentnegotiation.ContentNegotiation
import io.ktor.server.plugins.statuspages.StatusPages
import io.ktor.server.request.receive
import io.ktor.server.response.respond
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.post
import io.ktor.server.routing.routing
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.slf4j.LoggerFactory
import java.util.UUID
import java.util.concurrent.atomic.AtomicLong
import kotlin.random.Random

private val log = LoggerFactory.getLogger("payment-service")

@Serializable
data class Card(val cardNumber: String, val expMonth: Int = 12, val expYear: Int = 2030, val cvc: String = "")

@Serializable
data class ChargeRequest(val orderId: String, val amount: Double, val currency: String = "EGP", val card: Card)

@Serializable
data class ChargeResponse(
    val transactionId: String,
    val status: String,
    val orderId: String,
    val amount: Double,
    val currency: String,
    val last4: String,
)

@Serializable
data class RefundRequest(val transactionId: String, val amount: Double)

@Serializable
data class RefundResponse(val refundId: String, val transactionId: String, val status: String, val amount: Double)

@Serializable
data class ErrorResponse(val error: String, val code: String)

class PaymentDeclined(val code: String, message: String) : RuntimeException(message)

data class Settings(
    val processingDelayMs: Long = env("PROCESSING_DELAY_MS")?.toLong() ?: 300,
    val failureRate: Double = env("FAILURE_RATE")?.toDouble() ?: 0.0,
    val maxAmount: Double = env("MAX_AMOUNT")?.toDouble() ?: 250_000.0,
)

private fun env(name: String): String? = System.getenv(name)?.takeIf { it.isNotBlank() }

object Stats {
    val approved = AtomicLong()
    val declined = AtomicLong()
    val refunded = AtomicLong()
}

fun main() {
    val port = env("PORT")?.toInt() ?: 8085
    log.info("payment-service starting on port {}", port)
    embeddedServer(Netty, port = port, host = "0.0.0.0", module = { module(Settings()) }).start(wait = true)
}

fun Application.module(settings: Settings = Settings()) {
    install(ContentNegotiation) {
        json(Json { ignoreUnknownKeys = true })
    }
    install(StatusPages) {
        exception<PaymentDeclined> { call, e ->
            Stats.declined.incrementAndGet()
            log.info("payment declined: {}", e.message)
            call.respond(HttpStatusCode.PaymentRequired, ErrorResponse(e.message ?: "declined", e.code))
        }
        exception<BadRequestException> { call, e ->
            call.respond(HttpStatusCode.BadRequest, ErrorResponse(e.message ?: "bad request", "invalid_request"))
        }
    }
    monitor.subscribe(ApplicationStopping) { log.info("shutting down") }

    routing {
        get("/healthz") { call.respond(mapOf("status" to "ok")) }
        get("/readyz") { call.respond(mapOf("status" to "ready")) }
        get("/metrics") {
            call.respondText(
                """
                |# TYPE payments_approved_total counter
                |payments_approved_total ${Stats.approved.get()}
                |# TYPE payments_declined_total counter
                |payments_declined_total ${Stats.declined.get()}
                |# TYPE payments_refunded_total counter
                |payments_refunded_total ${Stats.refunded.get()}
                |""".trimMargin()
            )
        }

        post("/payments/charge") {
            val req = call.receive<ChargeRequest>()
            delay(settings.processingDelayMs) // pretend to talk to a card network
            authorize(req, settings)
            val tx = "txn_" + UUID.randomUUID().toString().replace("-", "").take(20)
            Stats.approved.incrementAndGet()
            log.info("charge approved order={} amount={} {} tx={}", req.orderId, req.amount, req.currency, tx)
            call.respond(
                ChargeResponse(tx, "approved", req.orderId, req.amount, req.currency, req.card.cardNumber.takeLast(4))
            )
        }

        post("/payments/refund") {
            val req = call.receive<RefundRequest>()
            if (!req.transactionId.startsWith("txn_")) throw BadRequestException("unknown transaction")
            delay(settings.processingDelayMs)
            Stats.refunded.incrementAndGet()
            log.info("refund issued tx={} amount={}", req.transactionId, req.amount)
            call.respond(RefundResponse("rf_" + UUID.randomUUID().toString().take(8), req.transactionId, "refunded", req.amount))
        }
    }
}

/** Fake card authorisation rules. See README for the list of test cards. */
fun authorize(req: ChargeRequest, settings: Settings) {
    val number = req.card.cardNumber.filter { it.isDigit() }
    if (req.amount <= 0) throw BadRequestException("amount must be positive")
    if (!Luhn.isValid(number)) throw PaymentDeclined("invalid_number", "card number is invalid")
    if (number == "4000000000000002") throw PaymentDeclined("card_declined", "card was declined")
    if (number == "4000000000009995") throw PaymentDeclined("insufficient_funds", "insufficient funds")
    if (req.amount > settings.maxAmount) throw PaymentDeclined("amount_too_large", "amount exceeds limit")
    if (settings.failureRate > 0 && Random.nextDouble() < settings.failureRate) {
        throw PaymentDeclined("processor_error", "random failure (FAILURE_RATE=${settings.failureRate})")
    }
}

object Luhn {
    fun isValid(number: String): Boolean {
        if (number.length !in 12..19 || number.any { !it.isDigit() }) return false
        val sum = number.reversed().mapIndexed { i, c ->
            val d = c - '0'
            if (i % 2 == 1) (d * 2).let { if (it > 9) it - 9 else it } else d
        }.sum()
        return sum % 10 == 0
    }
}

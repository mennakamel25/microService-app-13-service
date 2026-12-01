package com.nilemart.payment

import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.server.testing.testApplication
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class PaymentTest {
    private val fast = Settings(processingDelayMs = 0, failureRate = 0.0, maxAmount = 1000.0)

    @Test
    fun luhn() {
        assertTrue(Luhn.isValid("4242424242424242"))
        assertFalse(Luhn.isValid("4242424242424241"))
        assertFalse(Luhn.isValid("abc"))
    }

    @Test
    fun approvesTestCard() = testApplication {
        application { module(fast) }
        val res = client.post("/payments/charge") {
            contentType(ContentType.Application.Json)
            setBody("""{"orderId":"o1","amount":100.0,"card":{"cardNumber":"4242424242424242"}}""")
        }
        assertEquals(HttpStatusCode.OK, res.status)
    }

    @Test
    fun declinesDeclineCard() = testApplication {
        application { module(fast) }
        val res = client.post("/payments/charge") {
            contentType(ContentType.Application.Json)
            setBody("""{"orderId":"o1","amount":100.0,"card":{"cardNumber":"4000000000000002"}}""")
        }
        assertEquals(HttpStatusCode.PaymentRequired, res.status)
    }
}

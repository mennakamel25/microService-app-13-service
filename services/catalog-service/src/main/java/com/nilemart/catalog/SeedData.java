package com.nilemart.catalog;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.CommandLineRunner;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.util.List;

/**
 * Inserts the demo catalogue on first start. SKUs here must match the SKUs
 * inventory-service seeds stock for (NM-1001 .. NM-1012).
 */
@Component
public class SeedData implements CommandLineRunner {

    private static final Logger log = LoggerFactory.getLogger(SeedData.class);

    private final ProductRepository products;
    private final boolean enabled;

    public SeedData(ProductRepository products, @Value("${catalog.seed-data}") boolean enabled) {
        this.products = products;
        this.enabled = enabled;
    }

    @Override
    public void run(String... args) {
        if (!enabled || products.count() > 0) {
            return;
        }
        products.saveAll(List.of(
                p("NM-1001", "Aswan Wireless Earbuds", "Noise-cancelling earbuds with 30h battery.", "electronics", "1899.00", "🎧"),
                p("NM-1002", "Delta 4K Action Camera", "Waterproof action camera for Red Sea dives.", "electronics", "6450.00", "📷"),
                p("NM-1003", "Pharos Smart Watch", "Fitness tracking, GPS and 7-day battery.", "electronics", "4200.00", "⌚"),
                p("NM-1004", "Cairo Mechanical Keyboard", "Hot-swappable switches, Arabic/English keycaps.", "electronics", "2750.00", "⌨️"),
                p("NM-1005", "The Nile Cookbook", "120 classic Egyptian recipes, from koshari to feteer.", "books", "450.00", "📕"),
                p("NM-1006", "Kubernetes in Practice", "Hands-on guide to running production clusters.", "books", "980.00", "📘"),
                p("NM-1007", "Sinai Hiking Guide", "Trails, maps and camping tips for South Sinai.", "books", "380.00", "📗"),
                p("NM-1008", "Khan El Khalili Lantern", "Hand-made brass lantern with coloured glass.", "home", "1250.00", "🏮"),
                p("NM-1009", "Siwa Olive Oil 1L", "Cold-pressed extra virgin olive oil from Siwa.", "home", "320.00", "🫒"),
                p("NM-1010", "Egyptian Cotton Bed Sheets", "Giza long-staple cotton, 400 thread count.", "home", "2100.00", "🛏️"),
                p("NM-1011", "Alexandria Linen Shirt", "Breathable linen shirt for summer.", "fashion", "890.00", "👕"),
                p("NM-1012", "Leather Sandals", "Hand-stitched leather sandals.", "fashion", "760.00", "🩴")
        ));
        log.info("seeded {} products", products.count());
    }

    private static Product p(String sku, String name, String desc, String category, String price, String image) {
        return new Product(sku, name, desc, category, new BigDecimal(price), image);
    }
}

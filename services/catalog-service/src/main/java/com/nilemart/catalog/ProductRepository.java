package com.nilemart.catalog;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface ProductRepository extends JpaRepository<Product, Long> {

    Optional<Product> findBySku(String sku);

    @Query("""
            SELECT p FROM Product p
            WHERE p.active = true
              AND (:category IS NULL OR p.category = :category)
              AND (:q IS NULL OR LOWER(p.name) LIKE LOWER(CONCAT('%', CAST(:q AS string), '%')))
            ORDER BY p.id
            """)
    Page<Product> search(@Param("category") String category, @Param("q") String q, Pageable pageable);

    @Query("SELECT p.category AS name, COUNT(p) AS count FROM Product p WHERE p.active = true GROUP BY p.category ORDER BY p.category")
    List<CategoryCount> categories();

    interface CategoryCount {
        String getName();
        long getCount();
    }
}

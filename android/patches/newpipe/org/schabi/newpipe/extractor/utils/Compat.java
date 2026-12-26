package org.schabi.newpipe.extractor.utils;

import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import java.util.stream.Collector;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/**
 * Equivalentes compatibles con Android anterior a 13 (API < 33) de metodos introducidos en
 * Java 9/10/11 y Android 13: Optional.or/stream, Collectors.toUnmodifiableList, etc.
 */
public final class Compat {
    private Compat() {
    }

    @SuppressWarnings("unchecked")
    public static <T> Optional<T> or(final Optional<T> value,
                                     final Supplier<? extends Optional<? extends T>> supplier) {
        if (value.isPresent()) {
            return value;
        }
        return (Optional<T>) supplier.get();
    }

    public static <T> Stream<T> stream(final Optional<T> value) {
        return value.isPresent() ? Stream.of(value.get()) : Stream.empty();
    }

    public static <T> Collector<T, ?, List<T>> toUnmodifiableList() {
        return Collectors.collectingAndThen(Collectors.<T>toList(), Collections::unmodifiableList);
    }
}

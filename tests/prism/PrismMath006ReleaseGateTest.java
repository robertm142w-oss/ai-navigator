package com.asrm.prism.math;


import java.util.Random;


/**
 * PRISM-MATH-006 Release-Gate & Regression Test Suite.
 * Standalone, zero-dependency Java 21 executable calling the real production
 * com.asrm.prism.math.UnitSafeCalculator directly (no embedded mock calculator).
 */
public final class PrismMath006ReleaseGateTest {


    public static final double EPSILON = 1e-12;


    public static void main(String[] args) {
        System.out.println("================================================================================");
        System.out.println("STARTING PRISM-MATH-006 RELEASE-GATE AND REGRESSION TEST HARNESS");
        System.out.println("Target: com.asrm.prism.math.UnitSafeCalculator (Production API)");
        System.out.println("Runtime: Java " + System.getProperty("java.version") + " (Zero External Dependencies)");
        System.out.println("================================================================================");


        UnitSafeCalculator calc = new UnitSafeCalculator();


        // =========================================================================
        // SMOKE TESTS: 6 Confirmed Production Vectors
        // =========================================================================
        System.out.println("\n--- Executing 6 Confirmed Production Smoke Tests ---");
        assertEvalOk("Smoke-1 [10 + 20]", calc.evaluate("10 + 20"), 30.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalOk("Smoke-2 [100 - 45]", calc.evaluate("100 - 45"), 55.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalOk("Smoke-3 [2^3^2]", calc.evaluate("2^3^2"), 512.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalOk("Smoke-4 [-2^3^2]", calc.evaluate("-2^3^2"), -512.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalOk("Smoke-5 [50 J / 5 m]", calc.evaluate("50 J / 5 m"), 10.0, UnitSafeCalculator.Dimension.FORCE, "N");
        assertEvalOk("Smoke-6 [(3 m)^2]", calc.evaluateExtended("(3 m)^2"), 9.0, UnitSafeCalculator.Dimension.AREA, "m2");
        System.out.println("PASS: All 6 production smoke tests confirmed.");


        int passedGateCases = 0;


        // =========================================================================
        // PART 1: Preserved Baseline PRISM-MATH-005 Cases (Cases 1-27)
        // =========================================================================
        System.out.println("\n--- Executing Preserved PRISM-MATH-005 Baseline Cases (1-27) ---");


        assertEvalOk("Case 01", calc.evaluate("5 × 5"), 25.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalOk("Case 02", calc.evaluate("1 km + 500 m"), 1.5, UnitSafeCalculator.Dimension.LENGTH, "km");
        assertEvalOk("Case 03", calc.evaluate("1 kg + 500 g"), 1.5, UnitSafeCalculator.Dimension.MASS, "kg");
        assertEvalOk("Case 04", calc.evaluate("10 m ÷ 2 s"), 5.0, UnitSafeCalculator.Dimension.VELOCITY, "m/s");
        assertEvalFail("Case 05", calc.evaluate("10 / 0"), "ERR_DIV_BY_ZERO");
        assertEvalFail("Case 06", calc.evaluate("10 m / 0 s"), "ERR_DIV_BY_ZERO");
        assertEvalFail("Case 07", calc.evaluate("1e100 * 1e100"), "ERR_OVERFLOW");
        assertEvalFail("Case 08", calc.evaluate("1e-20 * 1e-20"), "ERR_UNDERFLOW");
        assertEvalFail("Case 09", calc.evaluate("10 m + 5 s"), "ERR_UNIT_MISMATCH");
        assertEvalFail("Case 10", calc.evaluate(null), "ERR_NULL_INPUT");
        assertEvalFail("Case 11", calc.evaluate(" "), "ERR_EMPTY_EXPRESSION");
        assertEvalOk("Case 12", calc.evaluate("1 gb + 512 mb"), 1.5, UnitSafeCalculator.Dimension.MEMORY_MB, "gb");
        assertEvalOk("Case 13", calc.evaluate("0°C to Fahrenheit"), 32.0, UnitSafeCalculator.Dimension.TEMPERATURE, "°F");
        assertEvalFail("Case 14", calc.evaluate("-300 °C"), "ERR_BELOW_ABSOLUTE_ZERO");
        assertEvalOk("Case 15", calc.evaluate("36 km/h to m/s"), 10.0, UnitSafeCalculator.Dimension.VELOCITY, "m/s");
        assertEvalOk("Case 16", calc.evaluate("10 m/s * 5 s"), 50.0, UnitSafeCalculator.Dimension.LENGTH, "m");
        assertEvalOk("Case 17", calc.evaluate("5 s * 10 m/s"), 50.0, UnitSafeCalculator.Dimension.LENGTH, "m");
        assertEvalOk("Case 18", calc.evaluate("5 m * 10 N"), 50.0, UnitSafeCalculator.Dimension.ENERGY, "J");
        assertEvalOk("Case 19", calc.evaluate("2 m × 3 m"), 6.0, UnitSafeCalculator.Dimension.AREA, "m2");
        assertEvalFail("Case 20", calc.evaluate("1e-999"), "ERR_UNDERFLOW");
        assertEvalOk("Case 21", calc.evaluate("1e-13"), 1e-13, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalFail("Case 22", calc.evaluate("1 ÷ 2 s"), "ERR_UNSUPPORTED_UNIT_QUOTIENT");
        assertEvalOk("Case 23", calc.evaluate("−2²"), -4.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertInvalidUnitRejected("Case 24", calc);
        assertEvalOk("Case 25", calc.evaluate("1 m ÷ 100 cm"), 1.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalOk("Case 26", calc.evaluate("-273.15 °C to K"), 0.0, UnitSafeCalculator.Dimension.TEMPERATURE, "K");
        assertEvalOk("Case 27", calc.evaluate("10 N × 5 m"), 50.0, UnitSafeCalculator.Dimension.ENERGY, "J");
        passedGateCases += 27;


        // =========================================================================
        // PART 2: PRISM-MATH-006 Vectors, Precedence & Precision (Cases 28-40)
        // =========================================================================
        System.out.println("\n--- Executing PRISM-MATH-006 Extended Cases (28-40) ---");


        assertEvalOk("Case 28", calc.evaluate("2^3^2"), 512.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalOk("Case 29", calc.evaluate("-2^3^2"), -512.0, UnitSafeCalculator.Dimension.DIMENSIONLESS, "");
        assertEvalOk("Case 30", calc.evaluate("50 J / 5 m"), 10.0, UnitSafeCalculator.Dimension.FORCE, "N");
        assertEvalOk("Case 31", calc.evaluate("50 J / 10 N"), 5.0, UnitSafeCalculator.Dimension.LENGTH, "m");
        assertEvalOk("Case 32", calc.evaluate("6 m2 * 2 m"), 12.0, UnitSafeCalculator.Dimension.VOLUME, "m3");
        assertEvalOk("Case 33", calc.evaluate("10 m/s / 2 s"), 5.0, UnitSafeCalculator.Dimension.ACCELERATION, "m/s2");
        assertEvalOk("Case 34", calc.evaluate("2 kg * 5 m/s2"), 10.0, UnitSafeCalculator.Dimension.FORCE, "N");
        assertEvalOk("Case 35", calc.evaluate("100 J / 5 s"), 20.0, UnitSafeCalculator.Dimension.POWER, "W");
        assertEvalOk("Case 36", calc.evaluateExtended("1 / 2 s"), 0.5, UnitSafeCalculator.Dimension.FREQUENCY, "Hz");
        assertEvalOk("Case 37", calc.evaluateExtended("(3 m)^2"), 9.0, UnitSafeCalculator.Dimension.AREA, "m2");
        assertEvalOk("Case 38", calc.evaluateExtended("(2 m)^3"), 8.0, UnitSafeCalculator.Dimension.VOLUME, "m3");


        // Case 39: Multi-hop conversion roundtrip (100 ft -> km -> mm -> ft) within 1e-12
        double initialFt = 100.0;
        UnitSafeCalculator.CalculationResult toKm = calc.convert(
                new UnitSafeCalculator.UnitValue(initialFt, UnitSafeCalculator.Dimension.LENGTH, "ft"), "km");
        UnitSafeCalculator.CalculationResult toMm = calc.convert(
                new UnitSafeCalculator.UnitValue(toKm.value, UnitSafeCalculator.Dimension.LENGTH, "km"), "mm");
        UnitSafeCalculator.CalculationResult backToFt = calc.convert(
                new UnitSafeCalculator.UnitValue(toMm.value, UnitSafeCalculator.Dimension.LENGTH, "mm"), "ft");
        double relError39 = Math.abs(backToFt.value - initialFt) / initialFt;
        if (!toKm.success || !toMm.success || !backToFt.success || !Double.isFinite(relError39) || relError39 > EPSILON) {
            throw new AssertionError(String.format("Case 39 Failed: Multi-hop ft roundtrip error %e exceeds threshold %e", relError39, EPSILON));
        }
        System.out.printf("PASS [Case 39] Multi-hop roundtrip 100 ft -> km -> mm -> ft: %.12f (relError: %e)%n", backToFt.value, relError39);


        // Case 40: Recursion depth limit (>32 nested parentheses)
        String deeplyNested = "(".repeat(35) + "1 + 1" + ")".repeat(35);
        assertEvalFail("Case 40", calc.evaluate(deeplyNested), "ERR_MAX_DEPTH");
        passedGateCases += 13;


        // =========================================================================
        // PART 3: Deterministic 1,000-Case Randomized Roundtrip Stress Harness
        // =========================================================================
        System.out.println("\n--- Executing Deterministic 1,000-Case Roundtrip Stress Harness ---");
        Random rng = new Random(20261209L);
        int stressPassCount = 0;


        for (int i = 1; i <= 1000; i++) {
            int checkType = rng.nextInt(6);
            double baseVal = 0.1 + (rng.nextDouble() * 10000.0);


            switch (checkType) {
                case 0 -> {
                    double s1 = convertScalar(calc, baseVal, UnitSafeCalculator.Dimension.LENGTH, "m", "km");
                    double s2 = convertScalar(calc, s1, UnitSafeCalculator.Dimension.LENGTH, "km", "ft");
                    double s3 = convertScalar(calc, s2, UnitSafeCalculator.Dimension.LENGTH, "ft", "in");
                    double s4 = convertScalar(calc, s3, UnitSafeCalculator.Dimension.LENGTH, "in", "mm");
                    double roundtrip = convertScalar(calc, s4, UnitSafeCalculator.Dimension.LENGTH, "mm", "m");
                    assertStressPrecision(i, baseVal, roundtrip);
                }
                case 1 -> {
                    double s1 = convertScalar(calc, baseVal, UnitSafeCalculator.Dimension.MASS, "kg", "lb");
                    double s2 = convertScalar(calc, s1, UnitSafeCalculator.Dimension.MASS, "lb", "g");
                    double roundtrip = convertScalar(calc, s2, UnitSafeCalculator.Dimension.MASS, "g", "kg");
                    assertStressPrecision(i, baseVal, roundtrip);
                }
                case 2 -> {
                    double s1 = convertScalar(calc, baseVal, UnitSafeCalculator.Dimension.TIME, "s", "min");
                    double s2 = convertScalar(calc, s1, UnitSafeCalculator.Dimension.TIME, "min", "h");
                    double s3 = convertScalar(calc, s2, UnitSafeCalculator.Dimension.TIME, "h", "ms");
                    double roundtrip = convertScalar(calc, s3, UnitSafeCalculator.Dimension.TIME, "ms", "s");
                    assertStressPrecision(i, baseVal, roundtrip);
                }
                case 3 -> {
                    double s1 = convertScalar(calc, baseVal, UnitSafeCalculator.Dimension.MEMORY_MB, "MB", "GB");
                    double s2 = convertScalar(calc, s1, UnitSafeCalculator.Dimension.MEMORY_MB, "GB", "KB");
                    double roundtrip = convertScalar(calc, s2, UnitSafeCalculator.Dimension.MEMORY_MB, "KB", "MB");
                    assertStressPrecision(i, baseVal, roundtrip);
                }
                case 4 -> {
                    double energyJ = baseVal;
                    double lengthM = 1.0 + rng.nextDouble() * 50.0;
                    UnitSafeCalculator.CalculationResult force = calc.evaluate(energyJ + " J / " + lengthM + " m");
                    if (!force.success) {
                        throw new AssertionError("FAIL [Stress Iteration " + i + "]: " + force.errorCode);
                    }
                    UnitSafeCalculator.CalculationResult energyCalc = calc.evaluate(force.value + " N * " + lengthM + " m");
                    if (!energyCalc.success) {
                        throw new AssertionError("FAIL [Stress Iteration " + i + "]: " + energyCalc.errorCode);
                    }
                    assertStressPrecision(i, energyJ, energyCalc.value);
                }
                case 5 -> {
                    double powerW = baseVal;
                    double timeS = 1.0 + rng.nextDouble() * 10.0;
                    double totalEnergy = powerW * timeS;
                    UnitSafeCalculator.CalculationResult derivedPower = calc.evaluate(totalEnergy + " J / " + timeS + " s");
                    if (!derivedPower.success) {
                        throw new AssertionError("FAIL [Stress Iteration " + i + "]: " + derivedPower.errorCode);
                    }
                    assertStressPrecision(i, powerW, derivedPower.value);
                }
            }
            stressPassCount++;
        }


        System.out.println("Stress Harness Completed: 1,000 / 1,000 deterministic rounds strictly within 1e-12 relative tolerance.");
        System.out.println("\n================================================================================");
        System.out.printf("SUMMARY: %d/40 Gate Cases + %d/1000 Roundtrip Stress Checks Passed%n", passedGateCases, stressPassCount);
        System.out.println("================================================================================");
    }


    private static double convertScalar(
            UnitSafeCalculator calc,
            double value,
            UnitSafeCalculator.Dimension dim,
            String fromUnit,
            String toUnit) {
        UnitSafeCalculator.CalculationResult res = calc.convert(
                new UnitSafeCalculator.UnitValue(value, dim, fromUnit),
                toUnit);
        if (!res.success || !Double.isFinite(res.value) || res.dimension != dim) {
            throw new AssertionError("Conversion failed (" + fromUnit + " -> " + toUnit + "): " + res.errorCode + " - " + res.message);
        }
        return res.value;
    }


    private static void assertEvalOk(
            String label,
            UnitSafeCalculator.CalculationResult res,
            double expectedVal,
            UnitSafeCalculator.Dimension expectedDim,
            String expectedUnit) {
        if (!res.success) {
            throw new AssertionError(String.format("FAIL [%s]: Expected OK but got %s (%s)", label, res.errorCode, res.message));
        }
        double denom = expectedVal == 0.0 ? 1.0 : Math.abs(expectedVal);
        double relDiff = Math.abs(res.value - expectedVal) / denom;
        if (!Double.isFinite(res.value) || !Double.isFinite(relDiff) || relDiff > EPSILON) {
            throw new AssertionError(String.format("FAIL [%s]: Expected %f but got %f (relError: %e)",
                    label, expectedVal, res.value, relDiff));
        }
        if (res.dimension != expectedDim) {
            throw new AssertionError(String.format("FAIL [%s]: Expected dimension %s but got %s",
                    label, expectedDim, res.dimension));
        }
        if (!expectedUnit.equals(res.unitLabel)) {
            throw new AssertionError(String.format("FAIL [%s]: Expected unit '%s' but got '%s'",
                    label, expectedUnit, res.unitLabel));
        }
        System.out.printf("PASS [%s] -> %.6f %s (%s)%n", label, res.value, res.unitLabel, res.dimension);
    }


    private static void assertEvalFail(
            String label,
            UnitSafeCalculator.CalculationResult res,
            String expectedCode) {
        if (res.success) {
            throw new AssertionError(String.format("FAIL [%s]: Expected failure %s but succeeded with %f",
                    label, expectedCode, res.value));
        }
        if (!expectedCode.equals(res.errorCode)) {
            throw new AssertionError(String.format("FAIL [%s]: Expected error code %s but got %s (%s)",
                    label, expectedCode, res.errorCode, res.message));
        }
        System.out.printf("PASS [%s] -> Guarded rejection: %s%n", label, res.errorCode);
    }


    private static void assertInvalidUnitRejected(String label, UnitSafeCalculator calc) {
        try {
            UnitSafeCalculator.UnitValue bad = new UnitSafeCalculator.UnitValue(
                    10.0, UnitSafeCalculator.Dimension.LENGTH, "invalid_unit_xyz");
            UnitSafeCalculator.CalculationResult res = calc.add(bad, bad);
            throw new AssertionError("FAIL [" + label + "]: Invalid unit was accepted: " + res.unitLabel);
        } catch (IllegalArgumentException ex) {
            System.out.printf("PASS [%s] -> Rejected invalid unit: %s%n", label, ex.getMessage());
        }
    }


    private static void assertStressPrecision(int iteration, double expected, double actual) {
        double relativeError = Math.abs(actual - expected) / Math.abs(expected);
        if (!Double.isFinite(actual) || !Double.isFinite(relativeError) || relativeError > EPSILON) {
            throw new AssertionError(String.format("FAIL [Stress Iteration %d]: Relative error %e exceeded epsilon %e (Expected %f, Got %f)",
                    iteration, relativeError, EPSILON, expected, actual));
        }
    }
}
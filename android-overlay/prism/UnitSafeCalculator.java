package com.asrm.prism.math;


import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;


/**
 * Deterministic, unit-safe calculator for ASRM PRISM (PRISM-MATH-006).
 * Preserves 100% backward compatibility with all 27 PRISM-MATH-005 release-gate cases
 * while adding Z^8 integer SI + information exponent-vector dimensional algebra,
 * right-associative chained exponentiation (2^3^2 = 512), BigDecimal (DECIMAL128)
 * conversion precision, and explicit recursion depth protection.
 *
 * Kept strictly isolated from The Word until standalone Java 21 verification passes
 * and explicit owner authorization is granted.
 */
public final class UnitSafeCalculator {


    public enum Dimension {
        DIMENSIONLESS,
        LENGTH,
        AREA,
        VOLUME,
        TIME,
        FREQUENCY,
        VELOCITY,
        ACCELERATION,
        MASS,
        MEMORY_MB,
        TEMPERATURE,
        FORCE,
        ENERGY,
        POWER,
        COMPOUND
    }


    /**
     * Immutable 8-component integer exponent vector:
     * (L: length, M: mass, T: time, I: current, Theta: temperature, N: substance, J: luminosity, B: memory)
     */
    public static final class DimVector {
        public final int length;
        public final int mass;
        public final int time;
        public final int current;
        public final int temp;
        public final int substance;
        public final int luminosity;
        public final int memory;


        public static final DimVector ZERO = new DimVector(0, 0, 0, 0, 0, 0, 0, 0);


        public DimVector(int length, int mass, int time, int current, int temp, int substance, int luminosity, int memory) {
            this.length = length;
            this.mass = mass;
            this.time = time;
            this.current = current;
            this.temp = temp;
            this.substance = substance;
            this.luminosity = luminosity;
            this.memory = memory;
        }


        public DimVector add(DimVector other) {
            return new DimVector(
                    checkedAxis((long) this.length + other.length),
                    checkedAxis((long) this.mass + other.mass),
                    checkedAxis((long) this.time + other.time),
                    checkedAxis((long) this.current + other.current),
                    checkedAxis((long) this.temp + other.temp),
                    checkedAxis((long) this.substance + other.substance),
                    checkedAxis((long) this.luminosity + other.luminosity),
                    checkedAxis((long) this.memory + other.memory)
            );
        }


        public DimVector subtract(DimVector other) {
            return new DimVector(
                    checkedAxis((long) this.length - other.length),
                    checkedAxis((long) this.mass - other.mass),
                    checkedAxis((long) this.time - other.time),
                    checkedAxis((long) this.current - other.current),
                    checkedAxis((long) this.temp - other.temp),
                    checkedAxis((long) this.substance - other.substance),
                    checkedAxis((long) this.luminosity - other.luminosity),
                    checkedAxis((long) this.memory - other.memory)
            );
        }


        public DimVector scale(int factor) {
            return new DimVector(
                    checkedAxis((long) this.length * factor),
                    checkedAxis((long) this.mass * factor),
                    checkedAxis((long) this.time * factor),
                    checkedAxis((long) this.current * factor),
                    checkedAxis((long) this.temp * factor),
                    checkedAxis((long) this.substance * factor),
                    checkedAxis((long) this.luminosity * factor),
                    checkedAxis((long) this.memory * factor)
            );
        }


        private static int checkedAxis(long value) {
            if (value < Integer.MIN_VALUE || value > Integer.MAX_VALUE) {
                throw new CalculatorException("ERR_DIMENSION_OVERFLOW", "Dimensional exponent exceeds supported integer bounds.");
            }
            return (int) value;
        }

        public Dimension toDimension() {
            if (equals(ZERO)) return Dimension.DIMENSIONLESS;
            if (current == 0 && substance == 0 && luminosity == 0 && memory == 0 && temp == 0) {
                if (mass == 0 && time == 0) {
                    if (length == 1) return Dimension.LENGTH;
                    if (length == 2) return Dimension.AREA;
                    if (length == 3) return Dimension.VOLUME;
                }
                if (mass == 0 && length == 0) {
                    if (time == 1) return Dimension.TIME;
                    if (time == -1) return Dimension.FREQUENCY;
                }
                if (mass == 0 && length == 1) {
                    if (time == -1) return Dimension.VELOCITY;
                    if (time == -2) return Dimension.ACCELERATION;
                }
                if (mass == 1 && length == 0 && time == 0) return Dimension.MASS;
                if (mass == 1 && length == 1 && time == -2) return Dimension.FORCE;
                if (mass == 1 && length == 2 && time == -2) return Dimension.ENERGY;
                if (mass == 1 && length == 2 && time == -3) return Dimension.POWER;
            }
            if (length == 0 && mass == 0 && time == 0 && current == 0 && temp == 0 && substance == 0 && luminosity == 0 && memory == 1) {
                return Dimension.MEMORY_MB;
            }
            if (length == 0 && mass == 0 && time == 0 && current == 0 && temp == 1 && substance == 0 && luminosity == 0 && memory == 0) {
                return Dimension.TEMPERATURE;
            }
            return Dimension.COMPOUND;
        }


        public String canonicalSiUnit() {
            Dimension d = toDimension();
            switch (d) {
                case DIMENSIONLESS: return "";
                case LENGTH: return "m";
                case AREA: return "m2";
                case VOLUME: return "m3";
                case TIME: return "s";
                case FREQUENCY: return "Hz";
                case VELOCITY: return "m/s";
                case ACCELERATION: return "m/s2";
                case MASS: return "kg";
                case MEMORY_MB: return "mb";
                case TEMPERATURE: return "K";
                case FORCE: return "N";
                case ENERGY: return "J";
                case POWER: return "W";
                default:
                    StringBuilder sb = new StringBuilder();
                    appendAxis(sb, "m", length);
                    appendAxis(sb, "kg", mass);
                    appendAxis(sb, "s", time);
                    appendAxis(sb, "A", current);
                    appendAxis(sb, "K", temp);
                    appendAxis(sb, "mol", substance);
                    appendAxis(sb, "cd", luminosity);
                    appendAxis(sb, "mb", memory);
                    return sb.toString().trim();
            }
        }


        private static void appendAxis(StringBuilder sb, String sym, int exp) {
            if (exp == 0) return;
            if (sb.length() > 0) sb.append('*');
            sb.append(sym);
            if (exp != 1) sb.append('^').append(exp);
        }


        @Override
        public boolean equals(Object o) {
            if (this == o) return true;
            if (!(o instanceof DimVector)) return false;
            DimVector that = (DimVector) o;
            return length == that.length
                    && mass == that.mass
                    && time == that.time
                    && current == that.current
                    && temp == that.temp
                    && substance == that.substance
                    && luminosity == that.luminosity
                    && memory == that.memory;
        }


        @Override
        public int hashCode() {
            return Objects.hash(length, mass, time, current, temp, substance, luminosity, memory);
        }
    }


    public static final class UnitValue {
        public final double value;
        public final Dimension dimension;
        public final DimVector vector;
        public final String unitLabel;


        public UnitValue(double value, Dimension dimension, String unitLabel) {
            this(value, dimension, vectorForDimension(dimension == null ? Dimension.DIMENSIONLESS : dimension), unitLabel);
        }


        public UnitValue(double value, Dimension dimension, DimVector vector, String unitLabel) {
            if (!Double.isFinite(value) || Math.abs(value) > MAX_ABS_VALUE) {
                throw new IllegalArgumentException("Non-finite or out-of-range value: " + value);
            }
            if (value != 0.0 && Math.abs(value) < MIN_ABS_VALUE) {
                throw new IllegalArgumentException("Sub-threshold underflow value: " + value);
            }
            this.dimension = dimension == null ? Dimension.DIMENSIONLESS : dimension;
            this.vector = vector == null ? vectorForDimension(this.dimension) : vector;
            String rawLabel = (unitLabel == null) ? "" : unitLabel.trim();


            if (this.dimension == Dimension.DIMENSIONLESS) {
                if (!rawLabel.isEmpty()) {
                    throw new IllegalArgumentException("Dimensionless value cannot carry unit label: " + rawLabel);
                }
                this.unitLabel = "";
            } else if (this.dimension == Dimension.COMPOUND) {
                this.unitLabel = rawLabel.isEmpty() ? this.vector.canonicalSiUnit() : rawLabel;
            } else {
                if (rawLabel.isEmpty()) {
                    throw new IllegalArgumentException("Dimensional value (" + this.dimension + ") requires a registered unit label.");
                }
                String key = rawLabel.toLowerCase(Locale.ROOT);
                Dimension registeredDim = UNIT_DIMENSIONS.get(key);
                if (registeredDim == null) {
                    throw new IllegalArgumentException("Invalid or unregistered unit: " + rawLabel);
                }
                if (registeredDim != this.dimension) {
                    throw new IllegalArgumentException(
                            "Unit '" + rawLabel + "' belongs to " + registeredDim + ", not " + this.dimension);
                }
                this.unitLabel = UNIT_CANONICAL.getOrDefault(key, rawLabel);
            }


            if (this.dimension == Dimension.TEMPERATURE) {
                validateTemperatureBounds(value, this.unitLabel, this.dimension);
            }
            this.value = value;
        }
    }


    public static final class CalculationResult {
        public final boolean success;
        public final double value;
        public final Dimension dimension;
        public final String unitLabel;
        public final String errorCode;
        public final String message;


        private CalculationResult(
                boolean success,
                double value,
                Dimension dimension,
                String unitLabel,
                String errorCode,
                String message) {
            this.success = success;
            this.value = value;
            this.dimension = dimension;
            this.unitLabel = unitLabel;
            this.errorCode = errorCode;
            this.message = message;
        }


        public static CalculationResult ok(double value, Dimension dimension, String unitLabel) {
            return new CalculationResult(true, value, dimension, unitLabel, "OK", "Success");
        }


        public static CalculationResult fail(String code, String msg) {
            return new CalculationResult(false, 0.0, Dimension.DIMENSIONLESS, "", code, msg);
        }
    }


    private enum TokenType {
        NUMBER,
        UNIT,
        TO,
        PLUS,
        MINUS,
        STAR,
        SLASH,
        CARET,
        LPAREN,
        RPAREN,
        EOF,
        INVALID
    }


    private static final class Token {
        final TokenType type;
        final String text;


        Token(TokenType type, String text) {
            this.type = type;
            this.text = text;
        }
    }


    private static final Map<String, Dimension> UNIT_DIMENSIONS;
    private static final Map<String, BigDecimal> UNIT_TO_BASE_BD;
    private static final Map<String, String> UNIT_CANONICAL;
    private static final MathContext MC_OUT = new MathContext(15, RoundingMode.HALF_UP);
    private static final MathContext MC_WORK = MathContext.DECIMAL128;
    private static final double MAX_ABS_VALUE = 1e150;
    private static final double MIN_ABS_VALUE = 1e-15;
    private static final int MAX_EXPRESSION_LENGTH = 512;
    public static final int MAX_RECURSION_DEPTH = 32;


    static {
        Map<String, Dimension> dims = new HashMap<>();
        Map<String, BigDecimal> factors = new HashMap<>();
        Map<String, String> canonical = new HashMap<>();


        // Length -> base meters (m)
        registerUnit(dims, factors, canonical, "m", Dimension.LENGTH, BigDecimal.ONE, "m");
        registerUnit(dims, factors, canonical, "km", Dimension.LENGTH, new BigDecimal("1000"), "km");
        registerUnit(dims, factors, canonical, "cm", Dimension.LENGTH, new BigDecimal("0.01"), "cm");
        registerUnit(dims, factors, canonical, "mm", Dimension.LENGTH, new BigDecimal("0.001"), "mm");
        registerUnit(dims, factors, canonical, "mi", Dimension.LENGTH, new BigDecimal("1609.344"), "mi");
        registerUnit(dims, factors, canonical, "ft", Dimension.LENGTH, new BigDecimal("0.3048"), "ft");
        registerUnit(dims, factors, canonical, "in", Dimension.LENGTH, new BigDecimal("0.0254"), "in");


        // Area -> base square meters (m2)
        registerUnit(dims, factors, canonical, "m2", Dimension.AREA, BigDecimal.ONE, "m2");
        registerUnit(dims, factors, canonical, "sq_m", Dimension.AREA, BigDecimal.ONE, "m2");
        registerUnit(dims, factors, canonical, "km2", Dimension.AREA, new BigDecimal("1000000"), "km2");
        registerUnit(dims, factors, canonical, "cm2", Dimension.AREA, new BigDecimal("0.0001"), "cm2");
        registerUnit(dims, factors, canonical, "ft2", Dimension.AREA, new BigDecimal("0.09290304"), "ft2");


        // Volume -> base cubic meters (m3)
        registerUnit(dims, factors, canonical, "m3", Dimension.VOLUME, BigDecimal.ONE, "m3");
        registerUnit(dims, factors, canonical, "cm3", Dimension.VOLUME, new BigDecimal("0.000001"), "cm3");
        registerUnit(dims, factors, canonical, "l", Dimension.VOLUME, new BigDecimal("0.001"), "L");
        registerUnit(dims, factors, canonical, "ml", Dimension.VOLUME, new BigDecimal("0.000001"), "mL");


        // Time -> base seconds (s)
        registerUnit(dims, factors, canonical, "s", Dimension.TIME, BigDecimal.ONE, "s");
        registerUnit(dims, factors, canonical, "sec", Dimension.TIME, BigDecimal.ONE, "s");
        registerUnit(dims, factors, canonical, "ms", Dimension.TIME, new BigDecimal("0.001"), "ms");
        registerUnit(dims, factors, canonical, "min", Dimension.TIME, new BigDecimal("60"), "min");
        registerUnit(dims, factors, canonical, "h", Dimension.TIME, new BigDecimal("3600"), "h");
        registerUnit(dims, factors, canonical, "hr", Dimension.TIME, new BigDecimal("3600"), "hr");


        // Frequency -> base Hertz (Hz)
        registerUnit(dims, factors, canonical, "hz", Dimension.FREQUENCY, BigDecimal.ONE, "Hz");
        registerUnit(dims, factors, canonical, "khz", Dimension.FREQUENCY, new BigDecimal("1000"), "kHz");
        registerUnit(dims, factors, canonical, "mhz", Dimension.FREQUENCY, new BigDecimal("1000000"), "MHz");


        // Velocity -> base meters per second (m/s)
        registerUnit(dims, factors, canonical, "mps", Dimension.VELOCITY, BigDecimal.ONE, "m/s");
        registerUnit(dims, factors, canonical, "m/s", Dimension.VELOCITY, BigDecimal.ONE, "m/s");
        registerUnit(dims, factors, canonical, "kmh", Dimension.VELOCITY, new BigDecimal("1000").divide(new BigDecimal("3600"), MC_WORK), "km/h");
        registerUnit(dims, factors, canonical, "km/h", Dimension.VELOCITY, new BigDecimal("1000").divide(new BigDecimal("3600"), MC_WORK), "km/h");
        registerUnit(dims, factors, canonical, "mph", Dimension.VELOCITY, new BigDecimal("1609.344").divide(new BigDecimal("3600"), MC_WORK), "mph");
        registerUnit(dims, factors, canonical, "mi/h", Dimension.VELOCITY, new BigDecimal("1609.344").divide(new BigDecimal("3600"), MC_WORK), "mph");


        // Acceleration -> base m/s2
        registerUnit(dims, factors, canonical, "m/s2", Dimension.ACCELERATION, BigDecimal.ONE, "m/s2");
        registerUnit(dims, factors, canonical, "mps2", Dimension.ACCELERATION, BigDecimal.ONE, "m/s2");


        // Mass -> base kilograms (kg)
        registerUnit(dims, factors, canonical, "kg", Dimension.MASS, BigDecimal.ONE, "kg");
        registerUnit(dims, factors, canonical, "g", Dimension.MASS, new BigDecimal("0.001"), "g");
        registerUnit(dims, factors, canonical, "lb", Dimension.MASS, new BigDecimal("0.45359237"), "lb");


        // Memory -> base megabytes (MB)
        registerUnit(dims, factors, canonical, "mb", Dimension.MEMORY_MB, BigDecimal.ONE, "mb");
        registerUnit(dims, factors, canonical, "kb", Dimension.MEMORY_MB, BigDecimal.ONE.divide(new BigDecimal("1024"), MC_WORK), "kb");
        registerUnit(dims, factors, canonical, "gb", Dimension.MEMORY_MB, new BigDecimal("1024"), "gb");


        // Force -> base newtons (N)
        registerUnit(dims, factors, canonical, "n", Dimension.FORCE, BigDecimal.ONE, "N");
        registerUnit(dims, factors, canonical, "kn", Dimension.FORCE, new BigDecimal("1000"), "kN");
        registerUnit(dims, factors, canonical, "lbf", Dimension.FORCE, new BigDecimal("4.4482216152605"), "lbf");


        // Energy -> base joules (J)
        registerUnit(dims, factors, canonical, "j", Dimension.ENERGY, BigDecimal.ONE, "J");
        registerUnit(dims, factors, canonical, "kj", Dimension.ENERGY, new BigDecimal("1000"), "kJ");


        // Power -> base watts (W)
        registerUnit(dims, factors, canonical, "w", Dimension.POWER, BigDecimal.ONE, "W");
        registerUnit(dims, factors, canonical, "kw", Dimension.POWER, new BigDecimal("1000"), "kW");


        // Temperature -> affine base Kelvin (K)
        registerUnit(dims, factors, canonical, "k", Dimension.TEMPERATURE, BigDecimal.ONE, "K");
        registerUnit(dims, factors, canonical, "kelvin", Dimension.TEMPERATURE, BigDecimal.ONE, "K");
        registerUnit(dims, factors, canonical, "c", Dimension.TEMPERATURE, BigDecimal.ONE, "°C");
        registerUnit(dims, factors, canonical, "°c", Dimension.TEMPERATURE, BigDecimal.ONE, "°C");
        registerUnit(dims, factors, canonical, "celsius", Dimension.TEMPERATURE, BigDecimal.ONE, "°C");
        registerUnit(dims, factors, canonical, "f", Dimension.TEMPERATURE, BigDecimal.ONE, "°F");
        registerUnit(dims, factors, canonical, "°f", Dimension.TEMPERATURE, BigDecimal.ONE, "°F");
        registerUnit(dims, factors, canonical, "fahrenheit", Dimension.TEMPERATURE, BigDecimal.ONE, "°F");


        UNIT_DIMENSIONS = Collections.unmodifiableMap(dims);
        UNIT_TO_BASE_BD = Collections.unmodifiableMap(factors);
        UNIT_CANONICAL = Collections.unmodifiableMap(canonical);
    }


    private static void registerUnit(
            Map<String, Dimension> dims,
            Map<String, BigDecimal> factors,
            Map<String, String> canonical,
            String symbol,
            Dimension dimension,
            BigDecimal toBaseFactor,
            String canonicalLabel) {
        dims.put(symbol, dimension);
        factors.put(symbol, toBaseFactor);
        canonical.put(symbol, canonicalLabel);
    }


    public static DimVector vectorForDimension(Dimension dim) {
        if (dim == null) return DimVector.ZERO;
        switch (dim) {
            case LENGTH: return new DimVector(1, 0, 0, 0, 0, 0, 0, 0);
            case AREA: return new DimVector(2, 0, 0, 0, 0, 0, 0, 0);
            case VOLUME: return new DimVector(3, 0, 0, 0, 0, 0, 0, 0);
            case TIME: return new DimVector(0, 0, 1, 0, 0, 0, 0, 0);
            case FREQUENCY: return new DimVector(0, 0, -1, 0, 0, 0, 0, 0);
            case VELOCITY: return new DimVector(1, 0, -1, 0, 0, 0, 0, 0);
            case ACCELERATION: return new DimVector(1, 0, -2, 0, 0, 0, 0, 0);
            case MASS: return new DimVector(0, 1, 0, 0, 0, 0, 0, 0);
            case FORCE: return new DimVector(1, 1, -2, 0, 0, 0, 0, 0);
            case ENERGY: return new DimVector(2, 1, -2, 0, 0, 0, 0, 0);
            case POWER: return new DimVector(2, 1, -3, 0, 0, 0, 0, 0);
            case MEMORY_MB: return new DimVector(0, 0, 0, 0, 0, 0, 0, 1);
            case TEMPERATURE: return new DimVector(0, 0, 0, 0, 1, 0, 0, 0);
            default: return DimVector.ZERO;
        }
    }


    /**
     * Standard evaluation preserving 100% compatibility with all 27 PRISM-MATH-005 release-gate rules.
     */
    public CalculationResult evaluate(String expression) {
        return evaluateInternal(expression, false);
    }


    /**
     * Extended evaluation enabling reciprocal dimensional quotients (e.g. 1 / 2 s -> 0.5 Hz)
     * and integer dimensional exponentiation (e.g. (3 m)^2 -> 9.0 m2).
     */
    public CalculationResult evaluateExtended(String expression) {
        return evaluateInternal(expression, true);
    }


    private CalculationResult evaluateInternal(String expression, boolean extendedMode) {
        if (expression == null) {
            return CalculationResult.fail("ERR_NULL_INPUT", "Expression must not be null.");
        }
        String trimmed = expression.trim();
        if (trimmed.isEmpty()) {
            return CalculationResult.fail("ERR_EMPTY_EXPRESSION", "Expression is empty.");
        }
        if (trimmed.length() > MAX_EXPRESSION_LENGTH) {
            return CalculationResult.fail("ERR_TOO_LONG", "Expression exceeds maximum allowed length.");
        }


        String normalized = trimmed
                .replace('×', '*')
                .replace('÷', '/')
                .replace('−', '-')
                .replace("²", "^2");


        List<Token> tokens = tokenize(normalized);
        for (Token t : tokens) {
            if (t.type == TokenType.INVALID) {
                return CalculationResult.fail("ERR_INVALID_TOKEN", "Invalid token in expression: " + t.text);
            }
        }


        Parser parser = new Parser(tokens, extendedMode);
        try {
            UnitValue result = parser.parseTopLevel(0);
            if (parser.current().type != TokenType.EOF) {
                return CalculationResult.fail("ERR_TRAILING_TOKEN", "Unexpected trailing token: " + parser.current().text);
            }
            if (!isFiniteSafe(result.value)) {
                return CalculationResult.fail("ERR_NON_FINITE", "Result is NaN, Infinite, or out of range.");
            }
            checkUnderflow(result.value, "Result underflowed minimum precision threshold (1e-15).");
            validateTemperatureBounds(result.value, result.unitLabel, result.dimension);
            double cleanVal = normalizePrecision(result.value);
            if (!isFiniteSafe(cleanVal)) {
                return CalculationResult.fail("ERR_OVERFLOW", "Result overflowed safe bounds.");
            }
            return CalculationResult.ok(cleanVal, result.dimension, result.unitLabel);
        } catch (CalculatorException ex) {
            return CalculationResult.fail(ex.code, ex.getMessage());
        } catch (IllegalArgumentException ex) {
            return CalculationResult.fail("ERR_INVALID_UNIT", ex.getMessage());
        } catch (RuntimeException ex) {
            return CalculationResult.fail("ERR_RUNTIME_GUARD", "Guarded runtime failure: " + ex.getClass().getSimpleName());
        }
    }


    public CalculationResult add(UnitValue a, UnitValue b) {
        if (a == null || b == null) {
            return CalculationResult.fail("ERR_NULL_OPERAND", "Operands must not be null.");
        }
        if (!isFiniteSafe(a.value) || !isFiniteSafe(b.value)) {
            return CalculationResult.fail("ERR_NON_FINITE", "Operand is non-finite.");
        }
        if (!a.vector.equals(b.vector)) {
            return CalculationResult.fail(
                    "ERR_UNIT_MISMATCH",
                    "Cannot add " + a.dimension + " and " + b.dimension + ".");
        }
        if (a.dimension == Dimension.TEMPERATURE) {
            return CalculationResult.fail(
                    "ERR_UNSUPPORTED_TEMP_OP",
                    "Direct addition of absolute temperatures is prohibited.");
        }
        try {
            BigDecimal aBase = toBaseBd(BigDecimal.valueOf(a.value), a.unitLabel, a.dimension);
            BigDecimal bBase = toBaseBd(BigDecimal.valueOf(b.value), b.unitLabel, b.dimension);
            BigDecimal sumBase = aBase.add(bBase, MC_WORK);
            String targetUnit = !a.unitLabel.isEmpty() ? a.unitLabel : b.unitLabel;
            double outVal = fromBaseBd(sumBase, targetUnit, a.dimension).doubleValue();
            if (!isFiniteSafe(outVal)) {
                return CalculationResult.fail("ERR_OVERFLOW", "Addition overflowed.");
            }
            checkUnderflow(outVal, "Addition underflowed minimum precision threshold.");
            return CalculationResult.ok(normalizePrecision(outVal), a.dimension, targetUnit);
        } catch (CalculatorException ex) {
            return CalculationResult.fail(ex.code, ex.getMessage());
        }
    }


    public CalculationResult subtract(UnitValue a, UnitValue b) {
        if (a == null || b == null) {
            return CalculationResult.fail("ERR_NULL_OPERAND", "Operands must not be null.");
        }
        if (!isFiniteSafe(a.value) || !isFiniteSafe(b.value)) {
            return CalculationResult.fail("ERR_NON_FINITE", "Operand is non-finite.");
        }
        if (!a.vector.equals(b.vector)) {
            return CalculationResult.fail(
                    "ERR_UNIT_MISMATCH",
                    "Cannot subtract " + b.dimension + " from " + a.dimension + ".");
        }
        try {
            BigDecimal aBase = toBaseBd(BigDecimal.valueOf(a.value), a.unitLabel, a.dimension);
            BigDecimal bBase = toBaseBd(BigDecimal.valueOf(b.value), b.unitLabel, b.dimension);
            BigDecimal diffBase = aBase.subtract(bBase, MC_WORK);
            if (a.dimension == Dimension.TEMPERATURE) {
                double diffK = diffBase.doubleValue();
                if (!isFiniteSafe(diffK)) {
                    return CalculationResult.fail("ERR_OVERFLOW", "Subtraction overflowed.");
                }
                return CalculationResult.ok(normalizePrecision(diffK), Dimension.TEMPERATURE, "K");
            }
            String targetUnit = !a.unitLabel.isEmpty() ? a.unitLabel : b.unitLabel;
            double outVal = fromBaseBd(diffBase, targetUnit, a.dimension).doubleValue();
            if (!isFiniteSafe(outVal)) {
                return CalculationResult.fail("ERR_OVERFLOW", "Subtraction overflowed.");
            }
            checkUnderflow(outVal, "Subtraction underflowed minimum precision threshold.");
            return CalculationResult.ok(normalizePrecision(outVal), a.dimension, targetUnit);
        } catch (CalculatorException ex) {
            return CalculationResult.fail(ex.code, ex.getMessage());
        }
    }


    public CalculationResult multiply(UnitValue a, UnitValue b) {
        if (a == null || b == null) {
            return CalculationResult.fail("ERR_NULL_OPERAND", "Operands must not be null.");
        }
        if (!isFiniteSafe(a.value) || !isFiniteSafe(b.value)) {
            return CalculationResult.fail("ERR_NON_FINITE", "Operand is non-finite.");
        }
        try {
            UnitValue prod = Parser.multiplyValues(a, b);
            checkUnderflow(prod.value, "Multiplication underflowed minimum precision threshold.");
            return CalculationResult.ok(normalizePrecision(prod.value), prod.dimension, prod.unitLabel);
        } catch (CalculatorException ex) {
            return CalculationResult.fail(ex.code, ex.getMessage());
        }
    }


    public CalculationResult divide(UnitValue numerator, UnitValue denominator) {
        if (numerator == null || denominator == null) {
            return CalculationResult.fail("ERR_NULL_OPERAND", "Operands must not be null.");
        }
        if (!isFiniteSafe(numerator.value) || !isFiniteSafe(denominator.value)) {
            return CalculationResult.fail("ERR_NON_FINITE", "Operand is non-finite.");
        }
        if (Math.abs(denominator.value) == 0.0) {
            return CalculationResult.fail("ERR_DIV_BY_ZERO", "Division by zero is not permitted.");
        }
        try {
            UnitValue q = Parser.divideValues(numerator, denominator, true);
            checkUnderflow(q.value, "Division underflowed minimum precision threshold.");
            return CalculationResult.ok(normalizePrecision(q.value), q.dimension, q.unitLabel);
        } catch (CalculatorException ex) {
            return CalculationResult.fail(ex.code, ex.getMessage());
        }
    }


    public CalculationResult convert(UnitValue source, String targetUnitSymbol) {
        if (source == null || targetUnitSymbol == null || targetUnitSymbol.trim().isEmpty()) {
            return CalculationResult.fail("ERR_NULL_OPERAND", "Source value and target unit are required.");
        }
        if (!isFiniteSafe(source.value)) {
            return CalculationResult.fail("ERR_NON_FINITE", "Source operand is non-finite.");
        }
        String key = targetUnitSymbol.trim().toLowerCase(Locale.ROOT);
        Dimension targetDim = UNIT_DIMENSIONS.get(key);
        if (targetDim == null) {
            return CalculationResult.fail("ERR_INVALID_UNIT", "Unknown target unit: " + targetUnitSymbol);
        }
        if (source.dimension != targetDim) {
            return CalculationResult.fail(
                    "ERR_UNIT_MISMATCH",
                    "Cannot convert " + source.dimension + " to " + targetDim + ".");
        }
        try {
            BigDecimal baseVal = toBaseBd(BigDecimal.valueOf(source.value), source.unitLabel, source.dimension);
            String canonicalOut = UNIT_CANONICAL.getOrDefault(key, targetUnitSymbol);
            double converted = fromBaseBd(baseVal, canonicalOut, targetDim).doubleValue();
            if (!isFiniteSafe(converted)) {
                return CalculationResult.fail("ERR_OVERFLOW", "Conversion overflowed safe bounds.");
            }
            checkUnderflow(converted, "Conversion underflowed minimum precision threshold.");
            return CalculationResult.ok(normalizePrecision(converted), targetDim, canonicalOut);
        } catch (CalculatorException ex) {
            return CalculationResult.fail(ex.code, ex.getMessage());
        }
    }


    private static void checkUnderflow(double val, String msg) {
        if (val != 0.0 && Math.abs(val) < MIN_ABS_VALUE) {
            throw new CalculatorException("ERR_UNDERFLOW", msg);
        }
    }


    private static void validateTemperatureBounds(double val, String unitLabel, Dimension dim) {
        if (dim != Dimension.TEMPERATURE) {
            return;
        }
        double kelvin = temperatureToKelvin(val, unitLabel);
        if (kelvin < -1e-9) {
            throw new CalculatorException(
                    "ERR_BELOW_ABSOLUTE_ZERO",
                    "Temperature below absolute zero (0 K / -273.15 °C / -459.67 °F): " + val + " " + unitLabel);
        }
    }


    private static double temperatureToKelvin(double val, String unitLabel) {
        String u = unitLabel == null ? "k" : unitLabel.trim().toLowerCase(Locale.ROOT);
        switch (u) {
            case "k":
            case "kelvin":
                return val;
            case "c":
            case "°c":
            case "celsius":
                return val + 273.15;
            case "f":
            case "°f":
            case "fahrenheit":
                return (val - 32.0) * (5.0 / 9.0) + 273.15;
            default:
                throw new CalculatorException("ERR_INVALID_UNIT", "Unsupported temperature unit: " + unitLabel);
        }
    }


    private static BigDecimal toBaseBd(BigDecimal val, String unitLabel, Dimension dim) {
        if (dim == Dimension.DIMENSIONLESS || unitLabel == null || unitLabel.isEmpty()) {
            return val;
        }
        if (dim == Dimension.TEMPERATURE) {
            double k = temperatureToKelvin(val.doubleValue(), unitLabel);
            if (k < -1e-9) {
                throw new CalculatorException(
                        "ERR_BELOW_ABSOLUTE_ZERO",
                        "Temperature below absolute zero (0 K): " + val + " " + unitLabel);
            }
            return BigDecimal.valueOf(Math.max(0.0, k));
        }
        if (dim == Dimension.COMPOUND) {
            return val;
        }
        BigDecimal factor = UNIT_TO_BASE_BD.get(unitLabel.toLowerCase(Locale.ROOT));
        if (factor == null) {
            throw new CalculatorException("ERR_INVALID_UNIT", "Unknown unit: " + unitLabel);
        }
        return val.multiply(factor, MC_WORK);
    }


    private static BigDecimal fromBaseBd(BigDecimal baseVal, String unitLabel, Dimension dim) {
        if (dim == Dimension.DIMENSIONLESS || unitLabel == null || unitLabel.isEmpty()) {
            return baseVal;
        }
        if (dim == Dimension.TEMPERATURE) {
            double kelvin = baseVal.doubleValue();
            if (kelvin < -1e-9) {
                throw new CalculatorException("ERR_BELOW_ABSOLUTE_ZERO", "Resulting temperature below 0 K.");
            }
            double clampedK = Math.max(0.0, kelvin);
            String u = unitLabel.trim().toLowerCase(Locale.ROOT);
            switch (u) {
                case "k":
                case "kelvin":
                    return BigDecimal.valueOf(clampedK);
                case "c":
                case "°c":
                case "celsius":
                    return BigDecimal.valueOf(clampedK - 273.15);
                case "f":
                case "°f":
                case "fahrenheit":
                    return BigDecimal.valueOf((clampedK - 273.15) * (9.0 / 5.0) + 32.0);
                default:
                    throw new CalculatorException("ERR_INVALID_UNIT", "Unsupported temperature unit: " + unitLabel);
            }
        }
        if (dim == Dimension.COMPOUND) {
            return baseVal;
        }
        BigDecimal factor = UNIT_TO_BASE_BD.get(unitLabel.toLowerCase(Locale.ROOT));
        if (factor == null || factor.compareTo(BigDecimal.ZERO) == 0) {
            throw new CalculatorException("ERR_INVALID_UNIT", "Unknown unit: " + unitLabel);
        }
        return baseVal.divide(factor, MC_WORK);
    }


    private static boolean isFiniteSafe(double v) {
        return !Double.isNaN(v) && !Double.isInfinite(v) && Math.abs(v) <= MAX_ABS_VALUE;
    }


    private static double normalizePrecision(double v) {
        if (v == 0.0) {
            return 0.0;
        }
        BigDecimal bd = BigDecimal.valueOf(v).round(MC_OUT);
        return bd.doubleValue();
    }


    private static List<Token> tokenize(String input) {
        List<Token> out = new ArrayList<>();
        int i = 0;
        int n = input.length();
        while (i < n) {
            char c = input.charAt(i);
            if (Character.isWhitespace(c)) {
                i++;
                continue;
            }
            if (Character.isDigit(c) || c == '.') {
                int start = i;
                boolean seenDot = (c == '.');
                boolean seenDigit = Character.isDigit(c);
                i++;
                while (i < n) {
                    char ch = input.charAt(i);
                    if (Character.isDigit(ch)) {
                        seenDigit = true;
                        i++;
                    } else if (ch == '.' && !seenDot) {
                        seenDot = true;
                        i++;
                    } else if ((ch == 'e' || ch == 'E') && seenDigit) {
                        int expStart = i;
                        i++;
                        if (i < n && (input.charAt(i) == '+' || input.charAt(i) == '-')) {
                            i++;
                        }
                        int expDigits = 0;
                        while (i < n && Character.isDigit(input.charAt(i))) {
                            expDigits++;
                            i++;
                        }
                        if (expDigits == 0) {
                            i = expStart;
                            break;
                        }
                    } else {
                        break;
                    }
                }
                String numStr = input.substring(start, i);
                if (!seenDigit || ".".equals(numStr)) {
                    out.add(new Token(TokenType.INVALID, numStr));
                } else {
                    out.add(new Token(TokenType.NUMBER, numStr));
                }
                continue;
            }
            if (Character.isLetter(c) || c == '°') {
                int start = i;
                i++;
                while (i < n && (Character.isLetterOrDigit(input.charAt(i))
                        || input.charAt(i) == '_'
                        || input.charAt(i) == '°')) {
                    i++;
                }
                // Compound slash units like km/h, m/s, m/s2
                if (i + 1 < n && input.charAt(i) == '/' && Character.isLetter(input.charAt(i + 1))) {
                    int slashPos = i;
                    int j = i + 1;
                    while (j < n && Character.isLetterOrDigit(input.charAt(j))) {
                        j++;
                    }
                    String compound = input.substring(start, j).toLowerCase(Locale.ROOT);
                    if (UNIT_DIMENSIONS.containsKey(compound)) {
                        out.add(new Token(TokenType.UNIT, compound));
                        i = j;
                        continue;
                    }
                    i = slashPos;
                }
                String word = input.substring(start, i).toLowerCase(Locale.ROOT);
                if ("to".equals(word) || "in".equals(word) || "as".equals(word)) {
                    out.add(new Token(TokenType.TO, word));
                } else if (UNIT_DIMENSIONS.containsKey(word)) {
                    out.add(new Token(TokenType.UNIT, word));
                } else {
                    out.add(new Token(TokenType.INVALID, word));
                }
                continue;
            }
            switch (c) {
                case '+': out.add(new Token(TokenType.PLUS, "+")); break;
                case '-': out.add(new Token(TokenType.MINUS, "-")); break;
                case '*': out.add(new Token(TokenType.STAR, "*")); break;
                case '/': out.add(new Token(TokenType.SLASH, "/")); break;
                case '^': out.add(new Token(TokenType.CARET, "^")); break;
                case '(': out.add(new Token(TokenType.LPAREN, "(")); break;
                case ')': out.add(new Token(TokenType.RPAREN, ")")); break;
                default: out.add(new Token(TokenType.INVALID, String.valueOf(c))); break;
            }
            i++;
        }
        out.add(new Token(TokenType.EOF, ""));
        return out;
    }


    private static final class CalculatorException extends RuntimeException {
        final String code;


        CalculatorException(String code, String message) {
            super(message);
            this.code = code;
        }
    }


    private static final class Parser {
        private final List<Token> tokens;
        private final boolean extendedMode;
        private int pos = 0;


        Parser(List<Token> tokens, boolean extendedMode) {
            this.tokens = tokens;
            this.extendedMode = extendedMode;
        }


        Token current() {
            if (pos >= tokens.size()) {
                return new Token(TokenType.EOF, "");
            }
            return tokens.get(pos);
        }


        Token consume() {
            Token t = current();
            if (pos < tokens.size()) {
                pos++;
            }
            return t;
        }


        private static void checkDepth(int depth) {
            if (depth > MAX_RECURSION_DEPTH) {
                throw new CalculatorException("ERR_MAX_DEPTH", "Maximum expression recursion depth exceeded: " + depth);
            }
        }


        UnitValue parseTopLevel(int depth) {
            checkDepth(depth);
            UnitValue value = parseExpression(depth + 1);
            if (current().type == TokenType.TO) {
                consume();
                if (current().type != TokenType.UNIT) {
                    throw new CalculatorException("ERR_MISSING_TARGET_UNIT", "Expected target unit after conversion keyword.");
                }
                Token target = consume();
                Dimension targetDim = UNIT_DIMENSIONS.get(target.text);
                if (value.dimension != targetDim) {
                    throw new CalculatorException(
                            "ERR_UNIT_MISMATCH",
                            "Cannot convert " + value.dimension + " to " + targetDim + ".");
                }
                BigDecimal baseVal = toBaseBd(BigDecimal.valueOf(value.value), value.unitLabel, value.dimension);
                String canonicalOut = UNIT_CANONICAL.getOrDefault(target.text, target.text);
                double converted = fromBaseBd(baseVal, canonicalOut, targetDim).doubleValue();
                if (!isFiniteSafe(converted)) {
                    throw new CalculatorException("ERR_OVERFLOW", "Conversion overflowed safe bounds.");
                }
                checkUnderflow(converted, "Conversion underflowed minimum precision threshold.");
                return new UnitValue(converted, targetDim, canonicalOut);
            }
            return value;
        }


        UnitValue parseExpression(int depth) {
            checkDepth(depth);
            UnitValue left = parseTerm(depth + 1);
            while (current().type == TokenType.PLUS || current().type == TokenType.MINUS) {
                Token op = consume();
                UnitValue right = parseTerm(depth + 1);
                if (!left.vector.equals(right.vector)) {
                    throw new CalculatorException(
                            "ERR_UNIT_MISMATCH",
                            "Incompatible units in " + op.text + ": " + left.dimension + " vs " + right.dimension);
                }
                if (left.dimension == Dimension.TEMPERATURE) {
                    throw new CalculatorException(
                            "ERR_UNSUPPORTED_TEMP_OP",
                            "Additive arithmetic on temperatures is restricted.");
                }
                BigDecimal leftBase = toBaseBd(BigDecimal.valueOf(left.value), left.unitLabel, left.dimension);
                BigDecimal rightBase = toBaseBd(BigDecimal.valueOf(right.value), right.unitLabel, right.dimension);
                BigDecimal combinedBase = (op.type == TokenType.PLUS)
                        ? leftBase.add(rightBase, MC_WORK)
                        : leftBase.subtract(rightBase, MC_WORK);
                String unitOut = !left.unitLabel.isEmpty() ? left.unitLabel : right.unitLabel;
                double finalVal = fromBaseBd(combinedBase, unitOut, left.dimension).doubleValue();
                if (!isFiniteSafe(finalVal)) {
                    throw new CalculatorException("ERR_OVERFLOW", "Arithmetic overflow in additive term.");
                }
                checkUnderflow(finalVal, "Additive term underflowed minimum precision threshold.");
                left = new UnitValue(finalVal, left.dimension, left.vector, unitOut);
            }
            return left;
        }


        UnitValue parseTerm(int depth) {
            checkDepth(depth);
            UnitValue left = parseUnary(depth + 1);
            while (current().type == TokenType.STAR || current().type == TokenType.SLASH) {
                Token op = consume();
                UnitValue right = parseUnary(depth + 1);
                if (op.type == TokenType.STAR) {
                    left = multiplyValues(left, right);
                } else {
                    left = divideValues(left, right, extendedMode);
                }
            }
            return left;
        }


        /**
         * Standard mathematical precedence: exponentiation (^) binds tighter than unary minus (-).
         * "-2^2" -> -4.0; "(-2)^2" -> 4.0; "-2^3^2" -> -512.0.
         */
        UnitValue parseUnary(int depth) {
            checkDepth(depth);
            if (current().type == TokenType.MINUS) {
                consume();
                UnitValue operand = parseUnary(depth + 1);
                double negated = -operand.value;
                validateTemperatureBounds(negated, operand.unitLabel, operand.dimension);
                return new UnitValue(negated, operand.dimension, operand.vector, operand.unitLabel);
            }
            if (current().type == TokenType.PLUS) {
                consume();
                return parseUnary(depth + 1);
            }
            return parsePower(depth + 1);
        }


        /**
         * Right-associative exponentiation: 2^3^2 parses as 2^(3^2) = 512.0.
         */
        UnitValue parsePower(int depth) {
            checkDepth(depth);
            UnitValue base = parsePrimary(depth + 1);
            if (current().type == TokenType.CARET) {
                consume();
                UnitValue exp = parseUnary(depth + 1);
                if (exp.dimension != Dimension.DIMENSIONLESS) {
                    throw new CalculatorException("ERR_EXP_UNIT", "Exponent must be dimensionless.");
                }
                if (Math.abs(exp.value) > 1000.0) {
                    throw new CalculatorException("ERR_EXP_BOUNDS", "Exponent exceeds safe bounds.");
                }
                if (base.dimension != Dimension.DIMENSIONLESS) {
                    if (!extendedMode) {
                        throw new CalculatorException("ERR_BASE_UNIT_EXP", "Exponentiation on unit values requires extended mode.");
                    }
                    int intExp = (int) Math.round(exp.value);
                    if (Math.abs(exp.value - intExp) > 1e-9 || intExp == 0) {
                        throw new CalculatorException("ERR_BASE_UNIT_EXP", "Dimensional exponent must be a non-zero integer.");
                    }
                    BigDecimal baseSi = toBaseBd(BigDecimal.valueOf(base.value), base.unitLabel, base.dimension);
                    double powVal = Math.pow(baseSi.doubleValue(), intExp);
                    if (!isFiniteSafe(powVal)) {
                        throw new CalculatorException("ERR_OVERFLOW", "Dimensional exponentiation overflowed.");
                    }
                    if (baseSi.signum() != 0 && powVal == 0.0) {
                        throw new CalculatorException("ERR_UNDERFLOW", "Dimensional exponentiation underflowed to zero.");
                    }
                    checkUnderflow(powVal, "Dimensional exponentiation underflowed.");
                    DimVector outVec = base.vector.scale(intExp);
                    Dimension outDim = outVec.toDimension();
                    return new UnitValue(powVal, outDim, outVec, outVec.canonicalSiUnit());
                }
                double powVal = Math.pow(base.value, exp.value);
                if (!isFiniteSafe(powVal)) {
                    throw new CalculatorException("ERR_OVERFLOW", "Exponentiation produced non-finite value.");
                }
                if (base.value != 0.0 && powVal == 0.0) {
                    throw new CalculatorException("ERR_UNDERFLOW", "Exponentiation underflowed to zero.");
                }
                checkUnderflow(powVal, "Exponentiation underflowed minimum precision threshold.");
                return new UnitValue(powVal, Dimension.DIMENSIONLESS, DimVector.ZERO, "");
            }
            return base;
        }


        UnitValue parsePrimary(int depth) {
            checkDepth(depth);
            Token t = current();
            if (t.type == TokenType.LPAREN) {
                consume();
                UnitValue inside = parseExpression(depth + 1);
                if (current().type != TokenType.RPAREN) {
                    throw new CalculatorException("ERR_MISSING_RPAREN", "Expected closing ')'.");
                }
                consume();
                return inside;
            }
            if (t.type == TokenType.NUMBER) {
                consume();
                double parsedNum;
                try {
                    parsedNum = Double.parseDouble(t.text);
                } catch (NumberFormatException ex) {
                    throw new CalculatorException("ERR_BAD_NUMBER", "Malformed number: " + t.text);
                }
                if (!isFiniteSafe(parsedNum)) {
                    throw new CalculatorException("ERR_OVERFLOW", "Literal number out of range: " + t.text);
                }
                if (parsedNum == 0.0 && hasNonZeroMantissa(t.text)) {
                    throw new CalculatorException("ERR_UNDERFLOW", "Literal number underflowed IEEE-754 double: " + t.text);
                }
                checkUnderflow(parsedNum, "Literal number underflowed minimum precision threshold: " + t.text);


                if (current().type == TokenType.UNIT) {
                    Token unitToken = consume();
                    Dimension dim = UNIT_DIMENSIONS.get(unitToken.text);
                    String canonicalLabel = UNIT_CANONICAL.getOrDefault(unitToken.text, unitToken.text);
                    validateTemperatureBounds(parsedNum, canonicalLabel, dim);
                    return new UnitValue(parsedNum, dim, canonicalLabel);
                }
                return new UnitValue(parsedNum, Dimension.DIMENSIONLESS, "");
            }
            throw new CalculatorException("ERR_SYNTAX", "Unexpected token: " + t.text);
        }


        private static boolean hasNonZeroMantissa(String numLiteral) {
            for (int i = 0; i < numLiteral.length(); i++) {
                char ch = numLiteral.charAt(i);
                if (ch == 'e' || ch == 'E') {
                    break;
                }
                if (ch >= '1' && ch <= '9') {
                    return true;
                }
            }
            return false;
        }


        static UnitValue multiplyValues(UnitValue a, UnitValue b) {
            if (a.dimension == Dimension.TEMPERATURE || b.dimension == Dimension.TEMPERATURE) {
                throw new CalculatorException(
                        "ERR_UNSUPPORTED_TEMP_OP",
                        "Multiplication on absolute temperature values is prohibited.");
            }
            if (a.dimension == Dimension.DIMENSIONLESS) {
                double prod = a.value * b.value;
                if (!isFiniteSafe(prod)) {
                    throw new CalculatorException("ERR_OVERFLOW", "Multiplication overflow.");
                }
                if (a.value != 0.0 && b.value != 0.0) {
                    checkUnderflow(prod, "Multiplication underflowed minimum precision threshold.");
                }
                return new UnitValue(prod, b.dimension, b.vector, b.unitLabel);
            }
            if (b.dimension == Dimension.DIMENSIONLESS) {
                double prod = a.value * b.value;
                if (!isFiniteSafe(prod)) {
                    throw new CalculatorException("ERR_OVERFLOW", "Multiplication overflow.");
                }
                if (a.value != 0.0 && b.value != 0.0) {
                    checkUnderflow(prod, "Multiplication underflowed minimum precision threshold.");
                }
                return new UnitValue(prod, a.dimension, a.vector, a.unitLabel);
            }


            BigDecimal aBase = toBaseBd(BigDecimal.valueOf(a.value), a.unitLabel, a.dimension);
            BigDecimal bBase = toBaseBd(BigDecimal.valueOf(b.value), b.unitLabel, b.dimension);
            double prodBase = aBase.multiply(bBase, MC_WORK).doubleValue();
            if (!isFiniteSafe(prodBase)) {
                throw new CalculatorException("ERR_OVERFLOW", "Multiplication overflow.");
            }
            if (aBase.compareTo(BigDecimal.ZERO) != 0 && bBase.compareTo(BigDecimal.ZERO) != 0) {
                checkUnderflow(prodBase, "Dimensional multiplication underflowed minimum precision threshold.");
            }


            DimVector outVec = a.vector.add(b.vector);
            Dimension outDim = outVec.toDimension();
            return new UnitValue(prodBase, outDim, outVec, outVec.canonicalSiUnit());
        }


        static UnitValue divideValues(UnitValue num, UnitValue den, boolean allowReciprocalUnits) {
            if (num.dimension == Dimension.TEMPERATURE || den.dimension == Dimension.TEMPERATURE) {
                throw new CalculatorException(
                        "ERR_UNSUPPORTED_TEMP_OP",
                        "Division on absolute temperature values is prohibited.");
            }
            if (Math.abs(den.value) == 0.0) {
                throw new CalculatorException("ERR_DIV_BY_ZERO", "Division by zero.");
            }
            BigDecimal numBase = toBaseBd(BigDecimal.valueOf(num.value), num.unitLabel, num.dimension);
            BigDecimal denBase = toBaseBd(BigDecimal.valueOf(den.value), den.unitLabel, den.dimension);
            if (denBase.compareTo(BigDecimal.ZERO) == 0) {
                throw new CalculatorException("ERR_DIV_BY_ZERO", "Denominator evaluates to zero.");
            }
            double qBase = numBase.divide(denBase, MC_WORK).doubleValue();
            if (!isFiniteSafe(qBase)) {
                throw new CalculatorException("ERR_OVERFLOW", "Division overflow.");
            }
            if (numBase.compareTo(BigDecimal.ZERO) != 0) {
                checkUnderflow(qBase, "Division underflowed minimum precision threshold.");
            }


            if (num.vector.equals(den.vector)) {
                return new UnitValue(qBase, Dimension.DIMENSIONLESS, DimVector.ZERO, "");
            }
            if (den.dimension == Dimension.DIMENSIONLESS) {
                double scaled = BigDecimal.valueOf(num.value)
                        .divide(BigDecimal.valueOf(den.value), MC_WORK)
                        .doubleValue();
                return new UnitValue(scaled, num.dimension, num.vector, num.unitLabel);
            }
            if (num.dimension == Dimension.DIMENSIONLESS && !allowReciprocalUnits) {
                throw new CalculatorException(
                        "ERR_UNSUPPORTED_UNIT_QUOTIENT",
                        "Unsupported reciprocal quotient in strict mode: " + num.dimension + " / " + den.dimension);
            }


            DimVector outVec = num.vector.subtract(den.vector);
            Dimension outDim = outVec.toDimension();
            return new UnitValue(qBase, outDim, outVec, outVec.canonicalSiUnit());
        }
    }
}
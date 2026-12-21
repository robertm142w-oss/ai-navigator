package com.asrm.prism.math;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
@CapacitorPlugin(name="PrismMath")
public final class PrismMathPlugin extends Plugin {
    @PluginMethod public void calculate(PluginCall call) {
        String expr = call.getString("expression", "");
        if (expr.length() > 256) { call.reject("Expression too long"); return; }
        try {
            UnitSafeCalculator.CalculationResult r = new UnitSafeCalculator().evaluateExtended(expr);
            JSObject result = new JSObject();
            result.put("success", r.success);
            if (r.success) {
                result.put("value", r.value);
                result.put("unit", r.unitLabel);
                result.put("dimension", r.dimension.name());
            } else {
                result.put("code", r.errorCode);
                result.put("message", r.message);
            }
            call.resolve(result);
        } catch (Exception e) { call.reject("PRISM calculation failed"); }
    }
}

package com.asrm.prism.math;
public final class IndependentGate {
 static int count=0, failures=0;
 static UnitSafeCalculator c=new UnitSafeCalculator();
 static void check(String label, boolean ok, String details){count++; if(!ok)failures++;System.out.printf("%s [%s] %s%n",ok?"PASS":"FAIL",label,details);}
 static void value(String expr, boolean extended,double val,UnitSafeCalculator.Dimension dim,String label){
  var r=extended?c.evaluateExtended(expr):c.evaluate(expr);
  double error=val==0?Math.abs(r.value):Math.abs((r.value-val)/val);
  check(expr,r.success&&Double.isFinite(r.value)&&error<=1e-12&&r.dimension==dim&&label.equals(r.unitLabel),r.success?Double.toString(r.value)+" "+r.unitLabel+" "+r.dimension:r.errorCode);
 }
 static void reject(String expr,boolean extended,String code){
  var r=extended?c.evaluateExtended(expr):c.evaluate(expr);check(expr.length()>80?"Overlength input":expr,!r.success&&code.equals(r.errorCode),r.success?"Unexpected success: "+r.value+" "+r.unitLabel:r.errorCode);
 }
 public static void main(String[] args){
  value("1e-13",false,1e-13,UnitSafeCalculator.Dimension.DIMENSIONLESS,"");
  value("1 ft to m",false,0.3048,UnitSafeCalculator.Dimension.LENGTH,"m");
  value("1 mi to km",false,1.609344,UnitSafeCalculator.Dimension.LENGTH,"km");
  value("1 lb to kg",false,0.45359237,UnitSafeCalculator.Dimension.MASS,"kg");
  value("1 h to s",false,3600,UnitSafeCalculator.Dimension.TIME,"s");
  value("1000 W to kW",false,1,UnitSafeCalculator.Dimension.POWER,"kW");
  value("100 °C to °F",false,212,UnitSafeCalculator.Dimension.TEMPERATURE,"°F");
  value("(2 m)^-1",true,0.5,UnitSafeCalculator.Dimension.COMPOUND,"m^-1");
  value("(0 m)^2",true,0,UnitSafeCalculator.Dimension.AREA,"m2");
  reject("(0.1 m)^1000",true,"ERR_UNDERFLOW");
  reject("((((1 m)^1000)^1000)^1000)^1000",true,"ERR_DIMENSION_OVERFLOW");
  reject("0.1^1000",false,"ERR_UNDERFLOW");
  reject("(2 m)^0.5",true,"ERR_BASE_UNIT_EXP");
  reject("2^1001",false,"ERR_EXP_BOUNDS");
  reject("1+".repeat(257)+"1",false,"ERR_TOO_LONG");
  reject("5 m + 4 kg",false,"ERR_UNIT_MISMATCH");
  reject("10 °C * 2",false,"ERR_UNSUPPORTED_TEMP_OP");
  System.out.printf("Independent checks: %d/%d passed%n",count-failures,count);
  if(failures>0)System.exit(1);
 }
}

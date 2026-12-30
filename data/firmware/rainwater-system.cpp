// Volume recycling example. No claim about filtration, chemistry or water potability.
static volatile unsigned long pulses=0;
static void IRAM_ATTR flowPulse(){++pulses;}
void setup() {
  Serial.begin(115200);pinMode(32,INPUT);pinMode(33,INPUT);pinMode(23,OUTPUT);
  attachInterrupt(digitalPinToInterrupt(33),flowPulse,RISING);lcdInit();
}
void loop() {
  const bool reserve=digitalRead(32);digitalWrite(23,reserve);
  char line[24];snprintf(line,sizeof(line),"EAU %lu ml",pulses*1000UL/450);
  lcdLine(0,reserve?"TRANSFERT ACTIF":"RESERVE BASSE");lcdLine(1,line);
  Serial.printf("FLOW_PULSES=%lu RESERVE=%d\n",pulses,reserve);delay(200);
}

// Irrigation + reversible linear actuator + servo positioning, all through real GPIO.
void setup() {
  Serial.begin(115200);pinMode(34,INPUT);pinMode(32,INPUT);
  for(int pin:{23,25,26,19})pinMode(pin,OUTPUT);
  analogReadResolution(12);analogSetPinAttenuation(34,ADC_11db);lcdInit();
}
void loop() {
  const int moisture=analogRead(34); // Calibrate dry/wet values for the selected soil.
  const bool reserve=digitalRead(32), watering=reserve&&moisture>2400;
  digitalWrite(23,watering);
  const bool extend=(millis()/8000)%2==0;
  digitalWrite(25,extend);digitalWrite(26,!extend);
  lcdLine(0,watering?"ARROSAGE ACTIF":"ARROSAGE ARRETE");
  lcdLine(1,reserve?"RESERVE DISPONIBLE":"RESERVE VIDE");
  Serial.printf("SOIL=%d WATERING=%d RESERVE=%d\n",moisture,watering,reserve);
  for(int i=0;i<10;i++){digitalWrite(19,HIGH);delayMicroseconds(1500);digitalWrite(19,LOW);delayMicroseconds(18500);}
}

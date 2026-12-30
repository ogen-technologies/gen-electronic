// LCD + OLED I2C and MAX7219 LED matrix clocked through ordinary GPIO.
static void matrixWrite(uint8_t reg,uint8_t value) {
  digitalWrite(5,LOW);
  for(int i=15;i>=0;--i) {
    digitalWrite(18,LOW);digitalWrite(19,(((uint16_t(reg)<<8)|value)>>i)&1);
    delayMicroseconds(2);digitalWrite(18,HIGH);delayMicroseconds(2);
  }
  digitalWrite(5,HIGH);
}
void setup() {
  Serial.begin(115200);pinMode(19,OUTPUT);pinMode(18,OUTPUT);pinMode(5,OUTPUT);digitalWrite(5,HIGH);
  lcdInit();lcdLine(0,"ECRANS CONNECTES");lcdLine(1,"LCD OLED LED");
  const uint8_t commands[]={0xae,0x20,0x00,0x21,0,127,0x22,0,7,0xa8,63,0xaf};
  Wire.beginTransmission(0x3c);Wire.write(0x00);Wire.write(commands,sizeof(commands));Wire.endTransmission();
  for(int packet=0;packet<64;packet++) {
    Wire.beginTransmission(0x3c);Wire.write(0x40);
    for(int j=0;j<16;j++)Wire.write((packet+j)%2?0x81:0x42);
    Wire.endTransmission();
  }
  matrixWrite(9,0);matrixWrite(10,7);matrixWrite(11,7);matrixWrite(12,1);
  for(int row=1;row<=8;row++)matrixWrite(row,0x81>>(row%4));
  Serial.println("LCD_OLED_LED_OK");
}
void loop(){delay(100);}

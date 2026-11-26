import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.InvertedLuminanceSource;
import com.google.zxing.LuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.client.j2se.BufferedImageLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.awt.image.BufferedImage;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.EnumMap;
import java.util.Map;
import javax.imageio.ImageIO;

public final class DecodeQr {
  public static void main(String[] args) throws Exception {
    if (args.length == 0) {
      System.err.println("Usage: decode-qr.java <png-path>...");
      System.exit(2);
    }

    QRCodeReader reader = new QRCodeReader();
    Map<DecodeHintType, Object> hints = new EnumMap<>(DecodeHintType.class);
    hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
    hints.put(DecodeHintType.CHARACTER_SET, "UTF-8");

    boolean anyFailed = false;
    for (String path : args) {
      try {
        BufferedImage image = ImageIO.read(new File(path));
        if (image == null) {
          System.out.println("FAIL\t" + path + "\tUnreadable image");
          anyFailed = true;
          continue;
        }
        LuminanceSource source = new BufferedImageLuminanceSource(image);
        Result result = null;
        String mode = "normal";
        try {
          result = reader.decode(new BinaryBitmap(new HybridBinarizer(source)), hints);
        } catch (Exception normalError) {
          reader.reset();
          result = reader.decode(new BinaryBitmap(new HybridBinarizer(new InvertedLuminanceSource(source))), hints);
          mode = "inverted";
        }
        reader.reset();
        String encoded = Base64.getEncoder().encodeToString(result.getText().getBytes(StandardCharsets.UTF_8));
        System.out.println("OK\t" + mode + "\t" + path + "\t" + encoded);
      } catch (Exception error) {
        reader.reset();
        System.out.println("FAIL\t" + path + "\t" + error.getClass().getSimpleName());
        anyFailed = true;
      }
    }

    if (anyFailed) {
      System.exit(1);
    }
  }
}


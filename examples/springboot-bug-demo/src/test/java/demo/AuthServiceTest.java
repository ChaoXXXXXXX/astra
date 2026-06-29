package demo;

public class AuthServiceTest {
  public static void main(String[] args) {
    AuthService service = new AuthService();
    if (!"alice".equals(service.login(" Alice "))) {
      throw new AssertionError("login should normalize username");
    }
  }
}

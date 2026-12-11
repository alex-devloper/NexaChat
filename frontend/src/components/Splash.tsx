const Splash = () => {
  return (
    <div
      style={{
        height: "100vh",
        width: "100vw",
        backgroundColor: "#000000",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <img
        src="/nexachat-logo.svg"
        alt="NexaChat"
        style={{
          height: "56px",
          objectFit: "contain",
        }}
      />
    </div>
  );
};

export default Splash;
